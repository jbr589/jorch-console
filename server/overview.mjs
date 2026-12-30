// The overview of the console, from one read of the registry: what waits for the human, what is stuck, what runs, what is queued,
// what is closed, the plans, the instructions in force, the requests between sessions, the handovers, the closure agreed ahead.
import { YES_ASKED } from './acceptance.mjs';
import { SETTLED, decided, isClosing, orchestratorOf } from './closing.mjs';
import { questionOf } from './gates.mjs';
import { endedBy, handoverOf, handoverRows, handoverWaits, observedIn, relievedRow } from './handover.mjs';
import { described, holding, inForce, late } from './instructions.mjs';
import { LAST_GO, levelSaid } from './level.mjs';
import { doing, isAlive, observedState } from './observed.mjs';
import { readQueue, readSlots } from './queue.mjs';
import { dayKey, hasAct, readQuota } from './quota.mjs';
import { payerOf } from './registry.mjs';
import { lackOf, namesOf, refusalOf, word } from './repositories.mjs';
import { notesOf, openRequests, requestRows, requestWaits } from './requests.mjs';

// The events are only ever added, and without an index: what is looked for in them is looked for among the newest. Older is unknown.
const RECENT = 20_000;
// The start of a session that has just closed is its first event: a closure whose time is known is to have its duration.
const STARTS = 500_000;
// The rows, in the transaction of the reader: nothing is worked out here.
function rows({ all, get, schema }, now) {
  const payer = payerOf(schema);
  // A gate with its answer stays `asked` until jorch has judged it: it no longer waits for the human.
  const gateAsked = (answer) => `EXISTS (SELECT 1 FROM gate
    WHERE gate.session = session.address AND gate.state = 'asked' AND gate.asks > 0 AND gate.tool_use IS ${answer})`;
  const SESSION = `SELECT *, ${gateAsked('NULL')} AS asked, ${gateAsked('NOT NULL')} AS answered,
    ${YES_ASKED} AS yesAsked, ${SETTLED}, ${payer} AS payer FROM session`;
  const events = (key, pick, where, newest = RECENT) => new Map(all(`SELECT ${key} AS key, act, at, ${pick}(id) FROM event
    WHERE id > (SELECT max(id) FROM event) - ${newest} AND ${where} GROUP BY ${key}`).map((row) => [row.key, row]));
  // The last report that counts; with `upTo` at 1, the last one filed, stale or not.
  const report = (address, upTo = 0) =>
    get('SELECT version, verdict, fields, stale FROM report WHERE session = ? AND stale <= ? ORDER BY version DESC LIMIT 1', address, upTo);
  const facts = (session) => ({
    ...session,
    run: get(`SELECT plan.id AS planId, plan.name AS plan, plan.repo, plan.state AS planState, run.live, task.state, task.failures
      FROM run JOIN plan ON plan.id = run.plan JOIN task ON task.run = run.id WHERE run.session = ?`, session.address),
    report: report(session.address),
    filed: report(session.address, 1),
    integration: get('SELECT state, evidence FROM integration WHERE session = ? ORDER BY id DESC LIMIT 1', session.address),
    // `pendingArbitration` in src/gates.mjs of jorch: no other decision is to be applied.
    decision: get(`SELECT answer FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0
      AND decision IN ('withdraw', 'abandon') ORDER BY id DESC LIMIT 1`, session.address),
    arbitrated: get(`SELECT 1 FROM gate WHERE session = ? AND type = 'arbitration' AND subject = '' AND state IN ('asked', 'decided')`,
      session.address) !== undefined,
    // Whether the last question about its closure has a yes that is not carried out.
    closeAgreed: get(`SELECT state = 'decided' AND decision = 'close' AND executed = 0 AS yes FROM gate
      WHERE session = ? AND type = 'closure' ORDER BY id DESC LIMIT 1`, session.address)?.yes === 1,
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
    schema,
    // Before schema 6, a repository has no short name, and the console says nothing of what it lacks.
    repos: schema >= 6 ? all('SELECT path, trunk, label, root FROM repo ORDER BY label') : [],
    // The goes of a need that are not used yet: work is open where one of them is.
    needs: schema >= 6
      ? all(`SELECT repo FROM gate WHERE type = 'go' AND plan IS NULL AND decision = 'go' AND executed = 0`) : [],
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
    gates: all(`SELECT gate.id, gate.session, gate.type, gate.subject, gate.question, gate.options, gate.asked_at, gate.asks, plan.name AS plan, gate.plan AS planId,
        plan.repo AS planRepo${schema >= 6 ? ', gate.repo AS asksFor' : ''}
      FROM gate LEFT JOIN plan ON plan.id = gate.plan WHERE gate.state = 'asked' AND gate.tool_use IS NULL ORDER BY gate.id`),
    // The plans whose new go has its answer, which jorch has not judged yet.
    answered: all(`SELECT plan FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL`),
    // Each live run holds a slot, whatever becomes of its session.
    holders: all(`SELECT run.session AS address, plan.name AS plan, plan.repo, plan.id AS planId FROM run JOIN plan ON plan.id = run.plan
      WHERE run.live = 1 ORDER BY run.id`),
    queued: all(`SELECT plan.id, plan.repo, plan.name, plan.path, plan.revision, repo.trunk,
      (SELECT max(gate.decided_at) FROM gate WHERE gate.plan = plan.id AND gate.type = 'go' AND gate.decision = 'go') AS since
      FROM plan LEFT JOIN repo ON repo.path = plan.repo WHERE plan.state = 'queued' ORDER BY since, plan.id`)
      // What the last go of this revision asks, from schema 6.
      .map((plan) => ({ ...plan, go: schema >= 6 ? get(LAST_GO, plan.id, plan.revision, null) : undefined })),
    // The questions about the ceiling of today, and its corrections, the last decided one first.
    usage: all(`SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'usage' AND state IN ('asked', 'decided')
      AND (target = ? OR target LIKE ?) ORDER BY decided_at DESC, id DESC`, dayKey(now), `${dayKey(now)} %`),
    // The last turn that counts of a session without a key: it ages the reading of the quota.
    worked: get(`SELECT max(event.at) AS at FROM event JOIN session ON session.address = event.actor
      WHERE event.id > (SELECT max(id) FROM event) - ${RECENT} AND event.act = 'Stop' ${schema >= 4 ? 'AND session.key_file IS NULL' : ''}
        AND event.at <= ?`, now - 2 * 60_000).at,
    slotFree: get(`SELECT object, at FROM notice WHERE kind = 'slot-free' ORDER BY id DESC LIMIT 1`),
    // The last question of the closure agreed ahead: once it is asked again, the former yes is over.
    closure: get(`SELECT id, subject, decision FROM gate WHERE type = 'closure' AND target = 'S0' ORDER BY id DESC LIMIT 1`),
    inbox: get(`SELECT count(*) AS count FROM notice WHERE recipient = 'S0' AND handled = 0`).count,
    turns: events('actor', 'max', `act = 'UserPromptSubmit'`),
    acts: events('actor', 'max', `act NOT IN ('listen', 'deliver')`),
    starts: events('object', 'min', `act IN ('launch', 'talk', 'frame', 'handover')`, STARTS),
    // How a session ended: an abandon that a reopening has not followed.
    ends: events('object', 'max', `act IN ('abandoned', 'reopen')`, STARTS),
    closedTotal: get(`SELECT count(*) AS count FROM session WHERE state = 'closed' AND type <> 'orchestrator'`).count,
    // A closure without its time, from before the registry kept it, comes last.
    closed: all(`SELECT address, name, repo, type, closed_at, harness_id FROM session WHERE state = 'closed' AND type <> 'orchestrator'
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
function cause(session) {
  const { observed, asked, answered, run, decision, arbitrated, report, closing } = session;
  if (observed === 'handing-over') return null; // the next one takes over what there is
  if (closing) return null; // jorch ends it by itself
  if (observed === 'failed-start') return { cause: observed, next: 'orchestrator' };
  const noGo = Boolean(run?.live) && run.planState === 'no go';
  // jorch refuses to resume, merge or close a run without its go: only the human moves it, unless they have already said what
  // becomes of its session.
  const next = noGo && !decided(session) ? 'go' : 'orchestrator';
  if (observed === 'interrupted') {
    return { cause: observed, gateOpen: Boolean(asked), ...(!asked && answered && { gateAnswered: true }), next };
  }
  if (decision) return { cause: 'decision', text: decision.answer, next: 'orchestrator' };
  if (run?.live && !noGo && run.state === 'failed' && run.failures > 1 && !arbitrated) return { cause: 'failed-twice', next: 'session' };
  if (!asked && !answered && ['blocked', 'question'].includes(report?.verdict)) return { cause: report.verdict, text: openPoints(report), next };
  return null;
}

// "Who frees a slot": who is next for a plan that waits for one, from the runs that hold them, each counted once.
function slotMover({ total, holders }, open, causes, living) {
  let human = 0;
  let eitherKind = 0;
  for (const { address } of holders) {
    const { observed, state, report, answered, closing } = open.get(address);
    const next = causes.get(address)?.next;
    // An answer that jorch has not judged yet still counts as the human's, while its session is there.
    const ofHuman = observed === 'waiting' || next === 'go' || (answered === 1 && observed === null && !closing);
    if (ofHuman) human += 1;
    if (ofHuman || closing || next === 'orchestrator' || (state === 'reported' && report?.verdict === 'done')) eitherKind += 1;
  }
  return human >= total ? 'human' : !living ? 'restart' : eitherKind >= total ? 'orchestrator' : 'nobody';
}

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

// What jorch says of each plan of the queue: the codes of its last `slot-free`, `<id>` or `<id>:<code>`.
const told = ({ slotFree }) => new Map(slotFree?.object.split(' ').map((one) => one.split(':')));

/**
 * What git says of the plans of the queue, and what each repository lacks, by its path: one where work is open, and, when it is
 * the only one, only while it has a plan in the queue.
 */
function looked(read, names) {
  const inQueue = new Set(read.queued.map((plan) => plan.repo));
  const open = new Set(!names.several ? inQueue : [
    ...inQueue, ...read.open.map((session) => session.repo), ...read.needs.map((gate) => gate.repo),
    ...read.plans.filter((plan) => plan.state === 'running').map((plan) => plan.repo),
  ]);
  const candidates = read.repos.filter(({ path }) => open.has(path));
  const { plans, repositories } = readQueue(read.queued, candidates, read.schema);
  const code = told(read);
  const lacks = new Map(candidates.flatMap((repo, index) => {
    const codes = new Set(read.queued.filter((plan) => plan.repo === repo.path).map((plan) => code.get(`${plan.id}`)));
    const lack = lackOf(repo, repositories[index], codes);
    return lack ? [[repo.path, { repo, ...lack }]] : [];
  }));
  return { plans, lacks };
}

// The plans of the queue, each with the first thing that it waits for and who moves. `repo` and `name` are still those of the
// registry: they join a plan to its prerequisites.
function queued(read, { plans, lacks }, { total, holders }, living, instructions, mover, ceiling) {
  const states = new Map(read.plans.map((plan) => [`${plan.repo}\n${plan.name}`, plan.state]));
  const code = told(read);
  return read.queued.map(({ id, repo, name, path, since, go }, index) => {
    const { changed, problem, requires, level } = plans[index];
    const pending = requires.map((one) => ({ name: one, state: states.get(`${repo}\n${one}`) ?? null })).filter((one) => one.state !== 'done');
    // From schema 6, jorch looks at the target of an instruction alone: where the orchestrator runs holds nothing elsewhere.
    const held = holding(instructions, { repo, plan: id }, read.schema >= 6 ? null : living);
    const lack = lacks.get(repo);
    const refused = read.schema >= 6 ? refusalOf(code.get(`${id}`)) : null;
    const wait = lack ? 'repository' : changed ? 'changed' : problem ? 'unreadable' : refused ? 'refused' : pending.length ? 'prerequisite'
      : held ? 'instruction' : total === null ? 'setting' : holders.length >= total ? 'no-slot' : ceiling.held ? 'over-quota' : null;
    const alone = wait === 'instruction' || (wait === 'prerequisite' && !pending.some((one) => one.state === 'abandoned'));
    // After their wait, the ceiling asks nothing more of the human today.
    const next = wait === null ? (living ? 'orchestrator' : 'restart') : wait === 'no-slot' ? mover : alone ? 'nobody'
      : wait === 'over-quota' && ceiling.declined ? 'tomorrow' : 'human';
    return {
      id, repo, name, path, since, wait, problem: wait === 'repository' ? lack.problem : wait === 'refused' ? refused.problem : problem,
      requires: pending, held: wait === 'instruction' ? held : null, next, told: code.has(`${id}`) ? read.slotFree.at : null,
      level: read.schema >= 6 ? levelSaid(go, level) : null,
      ...(wait === 'refused' && { act: refused.act }),
      ...(wait === 'over-quota' && ceiling.declined && { declined: ceiling.declined }),
    };
  });
}

// How to have a new go asked of an orchestrator, for a plan of `repository`: tell the last one, when it is there (`there`), or
// once it is back; else start one here. From schema 6, one orchestrator leads every repository.
function asking(repository, read, there) {
  if (read.schema >= 6 ? !read.lease : read.lease?.repo !== repository) return { tell: null, ...start(word(repository), read) };
  return { tell: there ? { address: there.address, name: there.name } : null, keyed: null, command: null };
}

// What only the human can start. A new go that is asked or answered (`newGo`) is enough, unless git cannot be read to take it.
// A plan that waits for the setting has its entry, that of the setting, one that waits for its repository that of the repository,
// one that waits for a slot those of the runs, and those that wait for the ceiling one for all, `ceilingWaits`.
function planWaits(queue, newGo, ask, names) {
  const theirs = ['setting', 'repository', 'no-slot', 'over-quota'];
  return queue.filter(({ id, wait, next }) => next === 'human' && !theirs.includes(wait) && (wait === 'unreadable' || !newGo.has(id)))
    .map(({ id, repo, name, path, wait, requires, since, problem, act }) => ({
      kind: 'plan', repo: names.repository(repo), name: names.plan(repo, name), path, cause: wait, since, problem,
      ...(act && { act }), ...ask(repo, id),
      requires: wait === 'prerequisite' ? requires.filter((one) => one.state === 'abandoned').map((one) => names.plan(repo, one.name)) : [],
    }));
}

// The plans that the ceiling of the day holds for the human, while no question about it is on screen or being judged.
function ceilingWaits(queue, read, open, reachable, names) {
  const plans = queue.filter(({ wait, next }) => wait === 'over-quota' && next === 'human');
  const asked = read.usage.some((gate) => gate.state === 'asked' && hasAct(gate, 'over')
    && (gate.tool_use !== null || open.get(gate.session)?.observed === 'waiting'));
  if (!plans.length || asked) return [];
  return [{
    kind: 'ceiling', plans: plans.map(({ repo, name }) => names.plan(repo, name)), since: null,
    tell: reachable ? { address: reachable.address, name: reachable.name } : null,
  }];
}

/** One entry for each repository that lacks something, by its short name. */
const repositoryWaits = (lacks) => [...lacks.values()]
  .map(({ repo, problem, act, command }) => ({ kind: 'repository', name: repo.label ?? repo.path, problem, act, command, since: null }));

// The runs that only a new go of their plan moves on: no notice of jorch asks it of the human.
function runWaits(open, causes, newGo, ask, names) {
  return [...open.values()].filter(({ address, run }) => causes.get(address)?.next === 'go' && !newGo.has(run.planId))
    .map(({ address, name, run }) => ({
      kind: 'no-go', address, name, plan: names.plan(run.repo, run.plan), repo: names.repository(run.repo), ...ask(run.repo, run.planId),
    }));
}

// What a run that is to be accepted says of itself: its question waits, not merged; a merge asked without a yes is no failure.
const waitsForYes = ({ observed, yesAsked }) => observed === 'waiting' && yesAsked === 1 && { waitsForYes: true };
const notAccepted = (integration) =>
  integration?.state === 'refused' && parsed(integration.evidence)?.code === 'not-accepted' && { notAccepted: true };

const running = (session, { turns, acts, inbox }, names, now) => {
  const { address, name, type, run, filed, handover } = session;
  const background = parsed(session.background);
  const last = acts.get(address);
  // Of a session opened again after its run was over, only the plan is said: the rest is the former work.
  const live = run?.live ? run : null;
  return {
    address, name, type, ...doing(session, { alive: isAlive, now }), sign: session.turn_at ?? null, payer: session.payer,
    interactive: session.interactive === 1,
    turn: session.turn === null ? null : session.turn === 1, turnSince: turns.get(address)?.at ?? null,
    background: Array.isArray(background) ? background.length : null, inbox: type === 'orchestrator' && handover?.role !== 'incoming' ? inbox : null,
    plan: run ? names.plan(run.repo, run.plan) : null, ...(run && !live && { over: true }),
    ...(live?.planState === 'no go' && { noGo: true }), task: live ? { state: live.state, failures: live.failures } : null,
    integration: live ? (session.integration?.state ?? null) : null, ...(live && notAccepted(session.integration)),
    ...waitsForYes(session),
    report: live && filed ? { version: filed.version, verdict: filed.verdict, stale: filed.stale === 1 } : null,
    last: last ? { act: last.act, at: last.at } : null, handover,
  };
};

function closure({ address, name, closed_at: at, harness_id: harness, run, report, merged }, { starts, ends, handovers }) {
  const points = openPoints(report);
  const start = starts.get(address)?.at;
  // No harness has ever said anything of a session that did not start.
  const how = harness === null ? 'never-started' : ends.get(address)?.act === 'abandoned' ? 'abandoned' : null;
  return {
    address, name, run, at, ...(how && { how }), verdict: report?.verdict ?? null,
    openPoints: report?.verdict === 'done' && Boolean(points) && !/^(none|n\/a)\.?$/i.test(points),
    range: merged?.expected && merged.merge ? { from: merged.expected, to: merged.merge } : null,
    duration: at !== null && start !== undefined ? at - start : null, handover: endedBy(handovers, address),
  };
}

// The yes given ahead to the closure of each finished talk, framing and former orchestrator, while it holds: its end is a date
// in UTC, or an empty text. From jorch 0.3.0, whose schema is 10, it covers the finished runs too.
function agreedAhead({ closure, schema }, now) {
  if (closure?.decision !== 'ahead') return null;
  const end = String(closure.subject ?? '');
  // A time without its zone is in UTC too, which `Date.parse` would take for the time of this machine.
  const ends = end ? Date.parse(/T| /.test(end) && !/(Z|[+-]\d\d:?\d\d)$/i.test(end) ? `${end}Z` : end) : null;
  // An end that cannot be read is not said to be still to come.
  return ends === null || ends > now ? { gate: `G${closure.id}`, ends, ...(schema >= 10 && { runs: true }) } : null;
}

function overview(read, dir, now) {
  // Names are given last: what joins the rows stays the bare name and the path.
  const names = namesOf(read.repos);
  const observe = (session) => ({
    ...session, name: names.session(session), observed: observedState(session, { asked: Boolean(session.asked), alive: isAlive, now }),
  });
  const open = new Map(read.open.map((session) => [session.address, observe(session)]));
  const handovers = new Map([...open.keys()].map((address) => [address, handoverOf(read.handovers, open, address, now)]));
  for (const [address, handover] of handovers) {
    const session = open.get(address);
    open.set(address, { ...session, handover, observed: observedIn(handover, session.observed) });
  }
  const { holder, living } = orchestratorOf(read.lease, open);
  // Its process is dead, so nothing of it runs any more, whatever its row still says.
  for (const [address, session] of open) {
    if (isClosing(session, living, now)) open.set(address, { ...session, observed: null, background: '[]', closing: true });
  }
  // A go or a closure that is only announced is asked 0 times: no question is on screen, and nothing waits.
  const asked = read.gates.filter((gate) => gate.asks > 0 && open.get(gate.session)?.observed === 'waiting');
  const entryOf = (gate, waits) => ({
    gate: `G${gate.id}`, type: gate.type, question: gate.question,
    plan: gate.plan === null ? null : names.plan(gate.planRepo, gate.plan),
    address: gate.session, name: open.get(gate.session).name, since: gate.asked_at,
    ...questionOf({ ...gate, plan: gate.planId }, waits),
    // A go without a plan, for a talk or a framing: nothing else says its repository.
    ...(names.several && gate.type === 'go' && gate.planId === null && gate.asksFor && { repo: names.repository(gate.asksFor) }),
    // Under the commit of a talk, jorch names the tests of its question.
    ...(gate.type === 'acceptance' && { commit: gate.subject.split('\n', 1)[0] }),
  });
  const gates = asked.map((gate) => ({ kind: 'gate', ...entryOf(gate, true) }));
  // jorch clears a start that was cut before it makes another one: that one has no say on who pays either.
  const [last, before] = read.paying;
  const known = { ...read, paying: holder?.observed === 'failed-start' && before?.started ? before : last };
  const setting = readSlots(dir);
  const slots = { total: setting.total, holders: read.holders.map(({ address, repo, plan }) => ({ address, plan: names.plan(repo, plan) })) };
  const instructions = inForce(read.instructions, now);
  // Before the queue: who frees a slot depends on them. An incoming session has no job yet, or never will: whatever becomes of
  // it, nobody resumes it.
  const causes = new Map([...open.values()].map((session) =>
    [session.address, session === living || session.handover?.role === 'incoming' ? null : cause(session)]));
  const git = looked(read, names);
  const ceiling = readQuota(dir, { gates: read.usage.filter((gate) => gate.state === 'decided'), worked: read.worked,
    keyed: read.paying[0]?.payer === 'key' }, now);
  const queue = queued(read, git, slots, living, instructions, slotMover(slots, open, causes, living), ceiling);
  const requests = openRequests(read, living, now, names);
  const reachable = living?.observed === 'handing-over' ? null : living; // else its window is gone
  const newGo = new Set([...asked.filter((gate) => gate.type === 'go').map((gate) => gate.planId), ...read.answered.map((one) => one.plan)]);
  // jorch takes the yes to what is announced in the window of the orchestrator alone.
  const goes = read.gates.filter((gate) => gate.asks === 0 && gate.session === reachable?.address);
  // By plan: an entry that asks for a new go says that it is announced.
  const announcedFor = new Map(goes.filter((gate) => gate.planId !== null).map((gate) => [gate.planId, `G${gate.id}`]));
  const ask = (repository, plan) => ({
    ...asking(repository, known, reachable), ...(announcedFor.has(plan) && { announced: announcedFor.get(plan) }),
  });
  const waiting = [
    ...(setting.total === null ? [{ kind: 'setting', file: setting.file, problem: setting.problem }] : []),
    ...repositoryWaits(git.lacks), ...(living ? [] : [restart(known, holder?.observed === 'interrupted')]), ...gates,
    ...runWaits(open, causes, newGo, ask, names), ...ceilingWaits(queue, read, open, reachable, names),
    ...planWaits(queue, newGo, ask, names),
    ...requestWaits(requests, read.notices, reachable), ...late(instructions, read.notices, open),
    ...handoverWaits(read.handovers, read.notices, open),
  ];
  const result = {
    waiting, announced: goes.map((gate) => entryOf(gate, false)), instructions: described(instructions, read.acknowledgements, [...open.values()], read.plans, names), requests, stuck: [], slots,
    quota: ceiling.quota,
    running: [], relieved: [], ahead: agreedAhead(read, now),
  };
  for (const session of open.values()) {
    if (session.state === 'relieved') {
      result.relieved.push(relievedRow(read.handovers, session));
      continue;
    }
    const incoming = session.handover?.role === 'incoming';
    // An orchestrator that is gone is in no group.
    if (session.type === 'orchestrator' && session !== living && !incoming) continue;
    const found = causes.get(session.address);
    if (!found) {
      result.running.push(running(session, read, names, now));
      continue;
    }
    const { address, name, payer, handover } = session;
    const next = found.next === 'orchestrator' && !living ? 'restart' : found.next;
    const held = found.cause === 'interrupted' ? holding(instructions, session, read.schema >= 6 ? null : living) : null;
    result.stuck.push({
      address, name, payer, run: Boolean(session.run), plan: session.run ? names.plan(session.run.repo, session.run.plan) : null,
      sign: session.turn_at ?? null, text: null, handover, gateOpen: false, held, ...found, next,
      ...(session.run && !session.run.live && { over: true }),
    });
  }
  // The live runs first, then the queue in its order, then the others: the sort keeps the order by name within each.
  const live = new Set(read.holders.map((one) => one.planId));
  const places = new Map(queue.map((one, index) => [one.id, index + 1]));
  const place = ({ id }) => (live.has(id) ? 0 : (places.get(id) ?? queue.length + 1));
  // As SQLite has sorted the bare names, by their bytes.
  const byName = (a, b) => (names.several ? Buffer.compare(Buffer.from(names.plan(a.repo, a.name)), Buffer.from(names.plan(b.repo, b.name))) : 0);
  return {
    ...result,
    queue: queue.map(({ id, repo, name, act, ...one }) => ({
      ...one, repo: names.repository(repo), name: names.plan(repo, name),
      requires: one.requires.map((before) => ({ ...before, name: names.plan(repo, before.name) })),
    })),
    closed: read.closed.map((session) => closure({ ...session, name: names.session(session) }, read)),
    closedTotal: read.closedTotal,
    plans: read.plans.toSorted((a, b) => place(a) - place(b) || byName(a, b)).map(({ id, repo, name, path, state, revision, attempts, ceiling, run }) => {
      const last = run && (open.get(run.address) ?? observe(run));
      // Why its live run is stuck, on a plan that is said to run.
      const stuck = state === 'running' && read.holders.some((one) => one.address === run?.address) && causes.get(run.address)?.cause;
      return {
        repo: names.repository(repo), name: names.plan(repo, name), path, state, revision, starts: attempts, ceiling,
        run: last ? {
          address: last.address, name: last.name, state: doing(last, { alive: isAlive, now }).state, verdict: last.report?.verdict ?? null, ...waitsForYes(last),
          ...(stuck && { cause: stuck }),
        } : null,
        notes: notesOf(read, id, names),
      };
    }),
  };
}

/** The outcome of one read of `registry`; with `ok`, its value is the `Overview`. */
export function readOverview(registry, { now = Date.now() } = {}) {
  const result = registry.read((tx) => rows(tx, now));
  // The processes, the setting, the quota and git are looked at, and all is sorted, once the transaction is over.
  return result.status === 'ok' ? { status: 'ok', value: overview(result.value, registry.dir, now) } : result;
}
