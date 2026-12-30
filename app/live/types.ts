// What the server gives, as written in docs/live-views.md. Times are in milliseconds; `null` means not known, or nothing.
export type Status = 'live' | 'no-registry' | 'other-schema' | 'needs-recovery' | 'busy' | 'unreadable';
// `site`: the name of the script of the built site, null when there is none.
// `overview` absent, with `?changes` only: that of the message before, on this connection.
// `folder`: that of the registry, with `no-registry` only. `now`: when the message was written. A server of before gives neither.
export interface Message { site: string | null; status: Status; readAt: number | null; schema: { found: number | null; known: number[] } | null; folder?: string; now?: number; overview?: Overview | null }
export interface Overview {
  waiting: Wait[]; announced: Announced[]; instructions: Instruction[]; requests: OpenRequest[]; stuck: Stuck[]; slots: Slots;
  quota: Quota; running: Running[]; queue: Queued[]; closed: Closed[]; closedTotal?: number; relieved: Relieved[]; plans: PlanRow[];
  // The closure agreed ahead; `ends` null: until the human takes it back; `runs`: it covers the runs too, from schema 10.
  ahead: { gate: string; ends: number | null; runs?: true } | null;
}

// The side of a session in a handover that is not transferred, and the other session. `goesOn`: jorch can still make it, else it gives it up.
export interface Handover { role: 'outgoing' | 'incoming'; other: string; goesOn: boolean }
export interface Relieved { address: string; name: string; by: string | null; command: string } // a former orchestrator, still open

// `key`: an API key; `claude`: Claude Code as it is set up, the only one before schema 4. The path of the key file is never given.
export type Payer = 'key' | 'claude';

export type Wait =
  | { kind: 'gate'; gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null;
      commit?: string; // of an `acceptance` gate: the commit that the human is to try
      repo?: string } & Question // `repo`: of a `go` without a plan, with several repositories
  // `name`: the short one of the repository; `act`: what the human is to do, as a sentence.
  | { kind: 'repository'; name: string; problem: string; act: string; command: string | null; since: null }
  // `keyed`: the orchestrator whose API key pays for the new sessions; the command has `<the same key file>` in the place of its path.
  // `resume`: to be run first, for one that ran and is gone; null for the others, and before schema 5.
  | { kind: 'orchestrator'; former: string | null; resume: string | null; keyed: string | null; command: string }
  | { kind: 'setting'; file: string; problem: string } // `problem` is in the words of the console
  // `requires`: the prerequisites that are abandoned, with the cause `prerequisite` only. `since`: when the go was given.
  | { kind: 'plan'; repo: string; name: string; path: string; cause: 'changed' | 'prerequisite' | 'unreadable' | 'refused'; requires: string[];
      since: number | null; problem: string | null; act?: string } & Asking // `problem` as in `Queued`; `act` with `refused` only
  | { kind: 'no-go'; address: string; name: string; plan: string; repo: string } & Asking // a stuck session with `next: 'go'`
  // The plans that the ceiling of the day holds, and the orchestrator to write to; null: once it is back.
  | { kind: 'ceiling'; plans: string[]; tell: { address: string; name: string } | null; since: null }
  // `address` and `name`: of the orchestrator, in whose window to go; `since`: when it was asked.
  | { kind: 'request'; request: string; type: string; text: Cut; from: Party; address: string; name: string; notice: number; since: number | null }
  // `notice`: the number to give to `jorch ack`; `since`: when the oldest of the late instructions was given.
  | { kind: 'unacknowledged'; address: string; name: string; orchestrator: boolean; instructions: string[]; notice: number; since: number | null }
  // Its handover was given up `times` times in a row: `reason` is the last one, `notices` the numbers to give to `jorch ack`.
  | { kind: 'handover'; address: string; name: string; times: number; reason: string | null; notices: number[]; since: number | null };
// `options`: the answers of a question, none when they cannot be read; null when it does not wait for one.
// `byJorch`: jorch alone has worded it; else a session has a say in it.
export interface Question { options: { label: string; text: string }[] | null; byJorch: boolean }
// How to have a new go asked: `tell` this orchestrator, or start one on `repo` with `command`. Both null: once the orchestrator is back.
// `keyed` as above, null without a `command` too.
// `announced`: `G<id>`, the new go of the plan, which `Overview.announced` has.
export interface Asking { tell: { address: string; name: string } | null; keyed: string | null; command: string | null; announced?: string }
// A go or a closure of the orchestrator that no question shows: the human gives it in writing. `options` is null.
export type Announced = { gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null;
  repo?: string } & Question; // `repo` as in a `gate` of `Wait`
export interface Cut { text: string; left: number } // how many characters are left out
export interface Party { address: string | null; name: string | null; plan: string | null; closed: boolean } // `address` null: the orchestrator
export interface OpenRequest {
  id: string; type: string; text: Cut; object: string | null; from: Party; to: Party;
  since: number | null; deadline: number; overdue: boolean; next: 'addressee' | 'orchestrator' | 'restart';
}
export interface Held { instruction: string; ends: number | null } // `I3`; null: until the human lifts it
export interface Instruction {
  id: string; words: string; scope: string; blocks: string; since: number | null; ends: number | null;
  readable: boolean; // false: what it covers cannot be read, and `targets` is the text of the registry
  targets: string[]; // the repository, or `<plan> (<repository>)`; with several repositories, the full name of a plan
  sessions: { address: string; name: string; acknowledged: number | null; owes: boolean }[]; // `owes`: it must acknowledge, and has not
}
/** The share of the Claude quota used, and the ceiling of the day. */
export interface Quota {
  problem: string | null; // why `usage.json` cannot be used
  read: number | null; // when the reading was made; null: none yet
  week: { used: number; resets: number; today: number | null } | null; // `today`: points; null: unknown
  reset: number | null; // when the week was reset, nothing of it read since; `week` is then null
  stale: boolean; // sessions have worked since the reading
  five: { used: number; resets: number; past: boolean } | null; // the window of 5 hours; `past`: reset since
  ceiling: {
    off: 'key' | 'none' | null; // why there is no ceiling at all
    wrong: string | null; // what makes its setting unusable
    share: number | null; // null: unknown, or none
    set: string | null; passed: boolean; yes: string | null; no: string | null; // the gates that count, as `G<id>`
  };
}
export interface Slots { total: number | null; holders: { address: string; plan: string }[] }
export interface Queued {
  repo: string; name: string; path: string; since: number | null; // when the go was given
  wait: 'repository' | 'changed' | 'refused' | 'prerequisite' | 'instruction' | 'setting' | 'no-slot' | 'over-quota' | 'unreadable' | null; // null: it can start
  held: Held | null; // with `instruction`
  // What stops the read, with `unreadable`, that the file is gone, with `changed`, or what is wrong, with `repository` and
  // `refused`: in the words of the console.
  problem: string | null;
  requires: { name: string; state: string | null }[]; // the prerequisites not done; null: no go was ever asked for it
  next: 'nobody' | 'orchestrator' | 'restart' | 'human' | 'tomorrow'; // `restart` and `human` are for the human; with `no-slot`, who frees a slot
  declined?: string; // with `over-quota` and `tomorrow`: the gate by which the human said to wait
  told: number | null; // when the last `slot-free` was written, if it names the plan
  level: string | null; // the level asked for the plan, as one text; null: nothing was asked, or nothing is known of it
}
export interface Stuck {
  address: string; name: string; payer: Payer; plan: string | null; sign: number | null; // `sign`: the last sign of life
  cause: 'failed-start' | 'interrupted' | 'decision' | 'failed-twice' | 'blocked' | 'question';
  run: boolean; // whether the session has a run, and so a page, as in `Closed`
  text: string | null; // the answer to apply, or the open points of the report
  held: Held | null; // with the cause `interrupted` only
  handover: Handover | null; gateOpen: boolean; next: 'orchestrator' | 'restart' | 'go' | 'session'; // `restart` and `go` are for the human
  gateAnswered?: true; // with the cause `interrupted`: no question is open, and one has an answer that jorch has not counted
  over?: true; // the run of `plan` is over: the session was opened again since
}
export interface Running {
  address: string; name: string; type: string; state: string; payer: Payer; interactive: boolean; // `state`: the one shown
  works: boolean; silent: boolean; sign: number | null; // `silent`: `turn` is 1 and does not run; `sign`: the last sign of life
  turn: boolean | null; turnSince: number | null; background: number | null; inbox: number | null;
  plan: string | null; task: { state: string; failures: number } | null; integration: string | null;
  waitsForYes?: true; notAccepted?: true; // its acceptance is asked; its last merge was refused for lack of it
  noGo?: true; // its run is live and its plan is `no go`
  over?: true; // the run of `plan` is over: `task`, `integration` and `report` are then null
  report: { version: number; verdict: string; stale: boolean } | null; last: { act: string; at: number } | null;
  handover: Handover | null;
}
export interface Closed {
  address: string; name: string; run: boolean; verdict: string | null; openPoints: boolean;
  range: { from: string; to: string } | null; duration: number | null;
  at?: number | null; // when it was closed; a server of before gives none
  how?: 'never-started' | 'abandoned'; // absent: an ordinary closure
  // `outgoing`: relieved by the other session, which has its run; `incoming`: it never relieved the other one, and `reason` says why.
  handover: { role: Handover['role']; other: string; reason: string | null } | null;
}
export interface PlanRow {
  repo: string; name: string; path: string; state: string; revision: string | null; starts: number; ceiling: number;
  run: { address: string; name: string; state: string; verdict: string | null; waitsForYes?: true;
    cause?: Stuck['cause'] } | null; // why it is stuck: a live run of a plan that is `running`
  notes: { count: number; last: { id: number; from: Party | null; at: number | null; text: Cut }[] } // `from` null: the human
}

// `movedTo`: the address of the session that has the run now, when another one has relieved the session asked for.
export type RunAnswer = RunDetail | { movedTo: string };
export interface RunDetail {
  former: string[]; handover: Handover | null; // `former`: the sessions that had the run before, the first one first
  address: string; name: string; stored: string; observed: string | null; shown: string; attempt: number; permissionMode: string | null;
  payer: Payer; interactive: boolean; plan: { name: string; path: string }; revision: string; version: string; live: boolean;
  level: string | null; // the level asked for this revision of the plan, as one text
  go: GateRow | null; launchedAt: number | null; closedAt: number | null;
  worktree: { path: string; branch: string; base: string; state: string } | null;
  task: { state: string; failures: number; start: string | null; checked: string | null; results: string; at: number | null };
  gates: GateRow[];
  integrations: { state: string; head: string; expected: string | null; merge: string | null; evidence: string | null; at: number | null }[];
  reports: { // each session counts its versions from 1
    session: string; version: number; verdict: string; stale: boolean; precheck: string; acknowledged: boolean;
    fields: string; anomalies: string | null; detail: string; at: number | null;
  }[];
  events: { at: number; actor: string; act: string; object: string | null }[]; // the last one first
  acceptance?: Acceptance;
  noGo?: { decided: boolean }; // a live run whose plan is `no go`; `decided`: what becomes of its session, and jorch can act on it
}
// What holds of the yes of the human. `waiting`: the question of the run has no answer. `accepted`: `G<id>`, the yes to the present
// commit of the worktree, not merged yet, and `untried`: that yes is to merge it without trying it. `unread`: a yes stands, but git
// cannot say which commit the worktree is at.
export interface Acceptance { waiting: boolean; accepted: string | null; untried?: true; unread: boolean }
export interface GateRow extends Question {
  gate: string; session: string; type: string; state: string; question: string; answer: string | null; note: string | null; at: number | null;
  commit?: string; // of an `acceptance` gate
  untried?: true; // of an `acceptance` gate: its yes is to merge without trying the work
  free?: true; // given in writing: `answer` has the words of the human
}

// The answer of /api/ideas.
export interface Ideas { repos: IdeaRepo[] }
export interface IdeaRepo {
  path: string; // by which the page knows the group
  key: string; // by which it keeps what its reader has ticked or opened; not shown
  title: string; // how the page says it
  name: string | null; // for `--repo`; null when it is not needed
  acts: string | null; // the repository on which `jorch idea` acts
  problem: string | null; // what stops the read of the ideas; `ideas` is then what was read before
  days: string | null; // what stops the read of the days alone
  read: boolean; // false: no read has succeeded yet
  ideas: Idea[]; // in the order of the page, whatever their state
}
export interface Idea {
  name: string; revision: string; title: string | null; // null: a file of another form
  source: string | null; state: 'open' | 'framed' | 'abandoned'; at: number | null; // in milliseconds
}

// `GET /api/costs`. `kept`: false before schema 7, whose registry keeps no cost; `sessions` is then empty.
export interface Costs { kept: boolean; sessions: ClosedCost[] }
// A closed session, as `jorch cost --json` says it, the last closed first. `cost`: null when jorch has not read it yet; `{}` when
// it cannot be known. `estimate`: of a run only, absent when its text cannot be read, a string when it is no such figure.
export interface ClosedCost {
  address: string; name: string; type: string; repo: string | null; closedAt: number | null; minutes: number | null; reopened: boolean;
  cost: { usd?: number | null; whole?: boolean; models?: Record<string, number>; read?: number; written?: number } | null;
  estimate?: { minutes: number; usd: number } | string | null;
  page: boolean; // it has the page of a run
}
