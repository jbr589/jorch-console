// What the server gives, as written in docs/live-views.md. Times are in milliseconds; `null` means not known, or nothing.
export type Status = 'live' | 'no-registry' | 'other-schema' | 'needs-recovery' | 'unreadable';
export interface Message { status: Status; readAt: number | null; schema: { found: number | null; known: number[] } | null; overview: Overview | null }
export interface Overview {
  waiting: Wait[]; instructions: Instruction[]; requests: OpenRequest[]; stuck: Stuck[]; slots: Slots; running: Running[]; queue: Queued[]; closed: Closed[]; relieved: Relieved[]; plans: PlanRow[];
}

// The side of a session in a handover that is not transferred, and the other session. `goesOn`: jorch can still make it, else it gives it up.
export interface Handover { role: 'outgoing' | 'incoming'; other: string; goesOn: boolean }
export interface Relieved { address: string; name: string; by: string | null; command: string } // a former orchestrator, still open

// `key`: an API key; `claude`: Claude Code as it is set up, the only one before schema 4. The path of the key file is never given.
export type Payer = 'key' | 'claude';

export type Wait =
  | { kind: 'gate'; gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null }
  // `keyed`: the orchestrator whose API key pays for the new sessions; the command has `<the same key file>` in the place of its path.
  // `resume`: to be run first, for one that ran and is gone; null for the others, and before schema 5.
  | { kind: 'orchestrator'; former: string | null; resume: string | null; keyed: string | null; command: string }
  | { kind: 'setting'; file: string; problem: string } // `problem` is in the words of the console
  // `requires`: the prerequisites that are abandoned, with the cause `prerequisite` only. `since`: when the go was given.
  | { kind: 'plan'; repo: string; name: string; path: string; cause: 'changed' | 'prerequisite' | 'unreadable'; requires: string[]; since: number | null;
      problem: string | null; keyed: string | null; command: string } // `problem` as in `Queued`; `command` starts an orchestrator on `repo`; `keyed` as above
  // `address` and `name`: of the orchestrator, in whose window to go; `since`: when it was asked.
  | { kind: 'request'; request: string; type: string; text: Cut; from: Party; address: string; name: string; notice: number; since: number | null }
  // `notice`: the number to give to `jorch ack`; `since`: when the oldest of the late instructions was given.
  | { kind: 'unacknowledged'; address: string; name: string; orchestrator: boolean; instructions: string[]; notice: number; since: number | null }
  // Its handover was given up `times` times in a row: `reason` is the last one, `notices` the numbers to give to `jorch ack`.
  | { kind: 'handover'; address: string; name: string; times: number; reason: string | null; notices: number[]; since: number | null };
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
  targets: string[]; // the repository, or `<plan> (<repository>)`
  sessions: { address: string; name: string; acknowledged: number | null; owes: boolean }[]; // `owes`: it must acknowledge, and has not
}
export interface Slots { total: number | null; holders: { address: string; plan: string }[] }
export interface Queued {
  repo: string; name: string; path: string; since: number | null; // when the go was given
  wait: 'changed' | 'prerequisite' | 'instruction' | 'setting' | 'no-slot' | 'unreadable' | null; // null: it can start
  held: Held | null; // with `instruction`
  problem: string | null; // what stops the read, with `unreadable`, or that the file is gone, with `changed`: in the words of the console
  requires: { name: string; state: string | null }[]; // the prerequisites not done; null: no go was ever asked for it
  next: 'nobody' | 'orchestrator' | 'restart' | 'human'; // `restart` and `human` are for the human
  told: number | null; // when the last `slot-free` was written, if it names the plan
}
export interface Stuck {
  address: string; name: string; payer: Payer;
  cause: 'failed-start' | 'interrupted' | 'decision' | 'failed-twice' | 'blocked' | 'question';
  run: boolean; // whether the session has a run, and so a page, as in `Closed`
  text: string | null; // the answer to apply, or the open points of the report
  held: Held | null; // with the cause `interrupted` only
  handover: Handover | null; gateOpen: boolean; next: 'orchestrator' | 'restart' | 'go' | 'session'; // `restart` and `go` are for the human
}
export interface Running {
  address: string; name: string; type: string; state: string; payer: Payer; interactive: boolean;
  turn: boolean | null; turnSince: number | null; background: number | null; inbox: number | null;
  plan: string | null; task: { state: string; failures: number } | null; integration: string | null;
  report: { version: number; verdict: string; stale: boolean } | null; last: { act: string; at: number } | null;
  handover: Handover | null;
}
export interface Closed {
  address: string; name: string; run: boolean; verdict: string | null; openPoints: boolean;
  range: { from: string; to: string } | null; duration: number | null;
  // `outgoing`: relieved by the other session, which has its run; `incoming`: it never relieved the other one, and `reason` says why.
  handover: { role: Handover['role']; other: string; reason: string | null } | null;
}
export interface PlanRow {
  repo: string; name: string; path: string; state: string; revision: string | null; starts: number; ceiling: number;
  run: { address: string; name: string; state: string; verdict: string | null } | null;
  notes: { count: number; last: { id: number; from: Party | null; at: number | null; text: Cut }[] } // `from` null: the human
}

// `movedTo`: the address of the session that has the run now, when another one has relieved the session asked for.
export type RunAnswer = RunDetail | { movedTo: string };
export interface RunDetail {
  former: string[]; handover: Handover | null; // `former`: the sessions that had the run before, the first one first
  address: string; name: string; stored: string; observed: string | null; attempt: number; permissionMode: string | null;
  payer: Payer; interactive: boolean; plan: { name: string; path: string }; revision: string; version: string; live: boolean;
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
}
export interface GateRow { gate: string; session: string; type: string; state: string; question: string; answer: string | null; note: string | null; at: number | null }
