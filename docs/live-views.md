# Live views: what they show, and how they read the registry

The console has three views on the registry of jorch: Sessions, Run and Plans. They only read. This page is their specification, for who
works on the console; to use it, read the [README](../README.md).

The reader wants five answers without asking anybody: what waits for me, what is stuck and who must move, what runs, what comes next, and what a
run gave.
The registry has no token count and no amount, so there is no cost view.

## Rules

- The console never writes in the registry, never creates a file or a folder in it, and never runs the `jorch` command: outside a session,
  jorch takes its caller for the human. The one program that it runs is git, for the two reads of "Slots and queue".
- A read is one bounded transaction, ended at once. A read left open makes the writes of jorch fail: a command after 5 seconds, a hook
  after 25.
- Every text of the registry is shown as text, never as HTML. No `innerHTML`, no request to a third party.
- A state is a sign, a word and a tone, never the tone alone. Signs and tones come from `app/concepts/marks.ts` only.
- The texts of the interface are in English. No name, path or extract of a real registry enters this repository: tests use made-up ones.
- Ceilings, which `scripts/size.mjs` looks at: 2,200 lines for `app`, `scripts` and `server` together, which is a warning, and 120,000
  bytes of compressed initial JavaScript, which is a failure: `npm run check` counts the lines, `node scripts/size.mjs --bundle`, after a
  build, the bytes. Live views are loaded on demand.
- A new test must be able to fail: break the code for a moment, see it red, put the code back.
- `npm ci` comes first in a new checkout. The browser tests take free ports only: two suites pass side by side on one machine, each on its own
  checkout and its own built site.

## What is copied from jorch

Two things come by a script from a checkout of jorch, and are never edited by hand: the concept pages, taken as they are on its
`origin/main`, and the description of the schema, taken at the commit that you give. Fetch first.

```sh
git -C <checkout of jorch> fetch
node scripts/concepts-drift.mjs --from <checkout of jorch>   # tells whether one of the two copies is behind
```

**The concept pages.** They are written in jorch, under `docs/concepts`. `content/concepts` is a copy of them: `content/concepts.lock.json`
holds the commit and the hash of each file, and `check` and `build` refuse a copy that differs.

The specification of jorch is not copied, so the links of the copy to `../spec/` and to the README of jorch work in the repository of jorch
only. The console shows the name of the file in their place.

```sh
node scripts/sync-concepts.mjs --from <checkout of jorch>
```

A published address never disappears in silence: `content/addresses.json` lists them, the sync adds the new ones and refuses to drop one. To
retire an address on purpose, remove its line by hand, then sync. A new state also needs its sign and tone in `app/concepts/marks.ts`.

**The description of the schema**, or lock: see "The schemas" below. When jorch has a new schema, keep the present lock beside the new one,
under the name of its number, and give up those that no registry has any more. Then write the new one, adapt `server/`, and run the tests:

```sh
cp content/registry.lock.json content/registry-5.lock.json   # read it too in server/registry.mjs
git -C <checkout of jorch> rev-parse HEAD                    # the commit of the installed jorch, when that checkout is the one installed
node scripts/sync-registry.mjs --from <checkout of jorch> --at <commit>
npm run check && npm run build && npm run test:e2e
```

## Reading the registry

**Folder**: `JORCH_STATE_DIR`, else `$XDG_STATE_HOME/jorch`, else `~/.local/state/jorch`. The file is `registry.db`, in SQLite, with the
default journal.

**Open** with `readOnly: true` and a timeout of 250 ms. `readOnly` refuses every write. The connection stays open between two reads, without
a transaction, so that `PRAGMA data_version` tells whether another process has committed. A file replaced by another one (its inode) is
opened again.

**Outcomes**, always named for the page. The reader names the first five and throws on any other failure, which the server names:

| Outcome | When |
| --- | --- |
| `ok` | the read is whole |
| `no-registry` | there is no folder, no file, or no table `meta` yet |
| `other-schema` | `meta.schema` is not that of a lock, or a table or a column of this lock is missing. An extra column is ignored, whatever its name and its table: a query of several tables names the table of each column. Comes with the number found, or null, and the numbers known |
| `needs-recovery` | SQLite error 776: jorch died while writing. Its next command repairs the file |
| `busy` | the 250 ms are over |
| `unreadable` | `read` or `changed` threw: a damaged file, a file that is not a database, a folder in its place, no permission, a process text that is not JSON. The server stays up |

There is no partial read: with `other-schema`, nothing else is read.

**The lock**, `content/registry.lock.json`, describes the last schema that the console knows: the commit of jorch it was read at, the schema
number, the SQL of every table, index and trigger, the columns of every table, and the answers of the function `observedState` of jorch.
Knowledge of the schema stays in this file and in `server/`: the browser never sees a table or a column name.

## Observed states

`interrupted`, `failed-start` and `waiting` are not stored: each reader works them out, as `observedState` in `src/launch.mjs` of jorch,
with `isAlive`, `holds` and `asks` in `src/hold.mjs`.

- A process is kept as a JSON text `{pid, starttime, boot_id}`. It is alive when `/proc/<pid>/stat` gives the same start time (field 22 of
  the file, counted after the last closing bracket of the command name), its state is not `Z`, `X` or `x`, and
  `/proc/sys/kernel/random/boot_id` is the same.
- A reservation (`holder`, `deadline`) holds when its process is alive and the deadline, in milliseconds, is not past.
- `launched`: `failed-start` when the reservation does not hold, else nothing is observed.
- `active` or `reported`: with a `holder`, the reservation alone counts, else the `process`. When it is dead, `interrupted`. Otherwise
  `waiting` when a gate of the session is `asked`, or `dialog` is not NULL (the harness shows a permission or a question). jorch also reads
  the conversation to tell that a dialog is over; the console reads the column only.
- Any other stored state: nothing is observed.

A death does not change the file: processes are looked at again every 5 seconds. So are `config.json` and the repositories of "Slots and queue".

## Slots and queue

As `src/slots.mjs` of jorch works them out. Nothing of it is stored, but the plans, their gos and the live runs.

- **Slots.** Each `run` with `live = 1` holds one, whatever the state of its session and its repository: a run that is dead, has reported or waits
  for an answer keeps its slot. Their number is `slots` in `config.json`, in the folder of the registry, a whole number above 0. It is 3 without
  the file or without the key. Any other content, or a file that cannot be read, is a setting that cannot be read: the number is then unknown.
  More slots may be held than there are: the human may launch over the number, or lower it.
- **Queue.** The plans in the state `queued`, in the order of their gos: the greatest `decided_at` of their gates with `type = 'go'` and
  `decision = 'go'`, then `plan.id`.
- **What a plan waits for.** The first line that is true. A prerequisite is an id of the `requires` of the plan. It is done when the plan of this
  name in the same repository is `done`.

| Wait | Rule | Who moves |
| --- | --- | --- |
| Changed | the first read of git gives another revision than `plan.revision`, or says that there is none | you: have a new go asked. When there is none, the page says "there is no <path> on <trunk>, or no branch <trunk>": have the go asked with the new path of the file if it was moved, else put it back first |
| Unreadable | the first read has no answer, or the second one, made only when the file has not changed: no repository there, a revision that is gone, no git | you: end what stops the read, which is named: the folder of the repository, git itself, the revision, or a call without an end |
| Prerequisite | one at least is not done | nobody, and the state of each is shown. You, when one of them is `abandoned`: it can never be done. Take it out of the `requires` of the plan on the trunk, then have a new go asked. To give this plan up too, have its go asked as it is, and answer "Not now" |
| Setting | the setting cannot be read | you: correct `config.json` |
| No slot | as many slots are held as there are, or more | nobody: it ends by itself |
| None: it can start | nothing above | the orchestrator |

What the page says of these acts holds with several repositories, where two plans may have the same name:

- A plan file is changed or put back on the trunk by a commit of the human: jorch lets no framing land the file of a plan that is queued.
- A new go is asked by an orchestrator of the repository of the plan only, and the present one may be on another: "Have the orchestrator of
  <repository> ask a new go. If the present one is on another repository, start one on this one first, with `jorch start <repository>
  --permission-mode <mode> --replace`: it closes the present one." The server makes the command as that of "Restart the orchestrator". The answer
  "Not now" withdraws the go already given, and the page says so.
- `jorch gate withdraw` takes the name of a plan, prefers the repository of the last orchestrator, and may so stop the run of another plan. The page
  speaks of it only where a go cannot be asked, for an unreadable plan and for one whose file is gone: "If it is gone for good, withdraw the go with
  `jorch gate withdraw <plan>`, but look on Plans first: with a plan of the same name in another repository, it may withdraw the go of that one."

When the orchestrator is gone, "the orchestrator" becomes "you: restart the orchestrator", as in "Stuck". What cannot be read of one plan changes
nothing for the others, except after a call given up, as below, and nothing for the state of the connection.

One limit is left aside on purpose. jorch launches a plan by its name and prefers the repository of the last orchestrator, so a plan of another
repository that can start is refused, or another one is taken for it, when a plan of the same name exists elsewhere. The console says "the
orchestrator" there too, as `jorch status` does: it is for jorch to settle, and the orchestrator sees the refusal.

**The two reads of git**, after the transaction and never in it, in the repository `plan.repo`:

- `git rev-parse --verify --quiet refs/heads/<trunk>:<path>`: the revision of the file on the trunk. The exit code 1 says that there is none, the
  file or the branch;
- `git cat-file blob <revision>`, only when the file has not changed: the text that the human has authorized, of which only the line `requires` of
  the header is read, a list of ids separated by commas. As for jorch, CRLF counts as LF, and the spaces around an id do not count. A revision
  never changes: it is read once. A text without this line in its header is unreadable. jorch reads the whole plan, and also holds one that its
  present version would refuse: the console leaves this aside on purpose.

git gets none of the `GIT_*` variables of the server, but `GIT_OPTIONAL_LOCKS=0` and `GIT_NO_LAZY_FETCH=1`: it writes nothing and asks no
network. A call is given up after 3 seconds, far more than a busy machine needs, since a plan said unreadable by mistake would call the human for
nothing. The server waits while git runs: after a call given up, all the plans of this repository are unreadable, without a call, for one minute.

**The notice `slot-free`** tells the orchestrator that plans of the queue can start or wait for the human. The `object` of the last one, open or
closed, lists them by `plan.id`, separated by spaces: `<id>` or `<id>:<code>`. Its `at` is when it was written, which does not
say that the orchestrator has read it. A go that could start at once is told by another notice, so a plan that can start may be in none.

## Sessions

Five groups, always in this order, each with its count: Waiting for you, Stuck, Running, Queue, Recently closed. An empty group says so in one
line. A session is in only one of Stuck, Running and Recently closed, and an orchestrator that is gone is in none of them.

**Waiting for you.** Nothing else may enter this group: an entry that does not wait for the human is a defect, as is a missing one of those
that this page describes. It is not all that waits for the human: what it leaves out is under this list. In this order:

- One entry when the setting of the slots cannot be read: the path of the file, what is wrong with it, and that the orchestrator launches nothing
  until it is corrected.
- One entry when the orchestrator is gone, as below.
- One entry for each `gate` in the state `asked`, with `tool_use` NULL, whose session is observed `waiting`: type, `G<id>`, plan (some
  gates have none), question, the session where to answer, and since when: `asked_at`. A gate with a `tool_use` has its answer: it stays
  `asked` until jorch has judged it, and no longer waits for the human.
- One entry for each plan of the queue that only an act of the human can start, in the order of the queue: Changed, Unreadable, and Prerequisite
  when one of them is abandoned. It says the plan, its repository, what is wrong, what to do as in the table
  of the waits, and since when it has its go. Three exceptions: a plan that waits for the setting, whose entry is above; and, for Changed and
  Prerequisite only, one whose new `go` is asked in a gate above, and one whose new `go` has its answer and is not judged yet, a `go` gate of the
  plan still `asked` with a `tool_use`. An unreadable plan keeps its entry: jorch reads git to take and to judge the answer.

The orchestrator is gone when the session of the `active` lease is observed `interrupted` or `failed-start`, or no lease is
`active`. A lease stays `active` when its harness dies, so the lease alone proves nothing. The entry is "Restart the orchestrator", with
the command `jorch start <repository> --permission-mode <mode> --replace` made from the last holder. Without any former holder: "Start the
orchestrator", with `jorch start <repository> --permission-mode <mode>`.

Under the group, always: "Permission prompts, other question dialogs and some notices of jorch, such as a failed turn of a run, are not seen here.
`jorch status` lists them." These are left out, and `jorch status` gives them to the human:

- a `dialog`: a session shows a permission, or a question that is no gate. The page only says that the session is `waiting`;
- the notice `turn-failed`, for the orchestrator as for the human: a turn of a live run has ended on an error, or was stopped by the human, or a
  turn that a key pays has ended on an error;
- the notice `gate-unproven`: an answer is counted, and nothing proves who gave it;
- the notice `deaf` for the human: the orchestrator is idle, and no `jorch wait` of it lives;
- the notice `late` for the human, when the orchestrator is late on something else than an instruction;
- a gate that has its answer, until jorch has judged it, and one of a dead session that another one is to relieve, until the handover is over.

Neither the page nor `jorch status` tells of a question written as plain text, or of a turn that failed without a live run and without a key.

The other notices for the human are covered: `gate-waiting` by the entry of its gate, or, when its session is gone, by what says to resume or to
restart it; `request-overdue`, `handover-failed` and the `late` of an instruction as the sections below say.

**Stuck.** Sessions that are not closed, orchestrators excepted. The first cause that is true is shown:

| Cause | Rule | Who moves |
| --- | --- | --- |
| Start failed | observed `failed-start` | the orchestrator |
| Interrupted | observed `interrupted`. With a gate still `asked`: "its question cannot be answered until it is resumed" | the orchestrator, or you when the plan of its live run is `no go`: a resume needs a go |
| Decision to apply | an `arbitration` gate of the session is `decided` with `executed = 0` and a `decision` that is not NULL (a choice or a free decision has none) | the orchestrator |
| Failed twice | the run is live, its task is `failed` with `failures > 1`, and no `arbitration` gate of the session with an empty `subject` is `asked` or `decided` | the session |
| Report blocked, Report question | the last report with `stale = 0` has this verdict, and no gate of the session is `asked` | the orchestrator |

When the orchestrator is gone, "the orchestrator" becomes "you: restart the orchestrator". A first failure, a refused integration, a report to
read and a notice are ordinary work: they show in Running.

**Running.** First, one line for the slots: "Slots: 2 of 3, held by S2 (pruning), S3 (sowing)", in the order of the runs, with "unknown" for a
number that cannot be read, and without holders when there are none. Without an overview, the line is "Slots: unknown". The addresses there are no
links: the entry of each holder, in Running or in Stuck, has it.

Then the other sessions that are not closed, several runs at once included, the living orchestrator included: observed or stored state, name,
type, turn (`turn` is 1, 0, or NULL for unknown) and since when (last `event` with `act = 'UserPromptSubmit'` and the session as `actor`), number
of background tasks (`background` is a JSON list, or NULL for unknown), `interactive` only when it is 1, last act (the last `event` with the
session as `actor`,
`listen` and `deliver` left out: a waiting command writes them by itself) and its time. For a run: plan,
task and failures, state of the last integration, last report, whatever its `stale`. A last report with `stale = 1` was sent back, or its session was
reopened since: the session is at work again, and the page says "it no longer counts" beside the verdict. For the orchestrator: its inbox, the number
of `notice` rows with `recipient = 'S0'` and `handled = 0`. Unknown is written "unknown", never "idle".

**Queue.** One entry for each plan of the queue, in its order: name, path, repository, since when it has its go, what it waits for and who moves,
with what is wrong when it is unreadable. What to do is said in Waiting for you only: by the entry of the plan, or by the gate of its new go.
Until the answer to this gate is judged, a second or so, Queue still says "you". A prerequisite that is not done is named with the state of its
plan, or "no go asked" when it has no row. When the last `slot-free` names the plan: when this notice was written, without a word on who has read
it. The files that a plan shares with a live run are not said: `jorch status` does.

**Recently closed.** The five sessions closed last, orchestrators excepted, the latest first: verdict of the last report with `stale = 0`, merged
range (`expected..merge` of the last `integrated` integration of the session), duration (from its first `event` `launch`, `talk` or `frame`,
with its address as `object`, to its closure), and "open points" when a `done` report leaves some: its field `Open points` is something else
than `none` or `n/a`, with or without a final full stop, in any case. For a run, it links to the report. It is not counted in "Waiting for you".

The closure of a session is `session.closed_at`. A session closed before the registry kept this time comes after the others, without a duration.
An address says nothing of the order of the closures.

In every group, a session links to `/sessions/<address>` only when it has a `run`, live or over: a talk, a framing and an orchestrator have no
page.

## Run

One page for each session that runs a plan, with its steps in order: Go, Launch, Task, the gates of the run, Integration, Report, Closure. A step
not reached says so.

| Step | From |
| --- | --- |
| Header | `session`: stored and observed state, `attempt`, `permission_mode`, `interactive` when it is 1; `run`: `revision`, `version`, `live`; `plan`: `name`, `path` |
| Go | the last `gate` with `type = 'go'`, `decision = 'go'`, the plan and the revision of the run, decided before the launch. It belongs to the session of the orchestrator |
| Launch | `worktree`: `path`, `branch`, `base`, `state` |
| Task | `task`: `state`, `failures`, `start_commit`, `checked_commit`; `results` is JSON, `{"<commit>": {"green": true}}` or `{"green": false, "why": "<text>"}` |
| Gates | every `gate` of the session: `type`, `state`, `question`, `answer`, `note`, `decided_at` |
| Integration | every `integration` of the run: `state`, `head`, `expected`, `merge`; `evidence` is JSON, `{"review": {"file", "verdict"}, "tests": {"files", "ran"}}`, or `{"code", "reason"}` once refused |
| Report | every `report`: `version`, `verdict`, `stale`, `precheck`, `acknowledged`; `fields` is a JSON object of texts by label, `anomalies` a JSON list of texts, `detail` a text |
| Events | the last 200 `event` rows whose `actor` or `object` is the address, or whose `object` holds one of the gates above. A `gate-answer` event may name several, separated by a space |

A JSON text of another shape is shown as it is.

Times are in milliseconds. Go and gates: `decided_at`. Launch: `at` of the `event` `launch` whose `object` is the address. Task: `ended_at`,
else `started_at`. Integration: `at` of each row, when it was asked. Report: `at` of each row. Closure: as in "Sessions". A step whose time is
missing has none. A step with a time also shows how long after the previous one that has a time.

## Plans

One row for each `plan`: name, path, repository, state, revision, starts used of those allowed (`attempts`, `ceiling`), last run with its session,
state (observed, else stored) and verdict. Live runs first, by name, then the queue in its order, then the others by name. Two repositories may
each have a plan of the same name and path: a plan is known by its repository and its name. A plan has a row
once its go was asked, so the page says: "Only the plans for which a go was asked at least once are listed."

## What every live page says

One line gives the state of the connection: its sign, its word, the time of the last read, and what the reader has to do. `Live` asks for nothing, so it
has no sentence.

The time of the last read stays whatever comes after that read: another state of the registry, a server that stops, a server started again, a reader
who leaves the live pages and comes back. It is "unknown" only when neither the page nor the server knows of a read. In the same way, a list that is
not there "cannot be read now" after a read, and "has not been read" when none is known.

An update does not take the focus from the reader: it stays on its link, also when the entry changes place. When the entry changes group, the focus goes
to a link of the same session, when the page still has one.

A live page is loaded when it is asked for. When it cannot be, because the server has stopped or the site was built again, the page that the reader is
on stays, and says so where it is in view, with what to do.

A browser keeps six connections to the server, and each tab on a live page holds one. With six, none is free until one of these tabs is
closed or leaves the live pages. A click on a live page that its tab has not shown yet waits without a word, in one of the six too. The page of a run
cannot read its run: it asks to close some tabs, unless it is `Disconnected`, which comes first. One more tab stays blank when it is opened by its
address; on a live page that it has already shown, it says `Disconnected` although the server runs. This limit is known and left as it is.

## What the server gives

`npm start` runs `server/server.mjs`, on `127.0.0.1` only, port `PORT` or 4174. It serves the built site and two reads. It accepts `GET` only,
a `Host` that is `127.0.0.1` or `localhost` with its own port, and an `Origin` that is absent or its own. All the rest is refused with 403 or 405.
Another account of the machine can read the console while it runs: this is a known limit of a server started on demand.

It goes on when nobody reads what it writes any more, as in `npm start 2>&1 | less` once `less` is quit. A SIGINT or a SIGTERM ends it at once, also
when the signal is sent to the process of `npm start` alone.

`GET /api/overview` is a stream of server-sent events. Each message is a whole `Message`: at the connection, at each change (checked every second),
and every 5 seconds. A client without a message for 15 seconds is disconnected.

`GET /api/runs/<address>` answers a `RunDetail`, 404 for an address without a run, or 503 with `{ status }` when the read has another outcome than
`ok`.

Times are in milliseconds. `null` means not known, or nothing.

```ts
type Status = 'live' | 'no-registry' | 'other-schema' | 'needs-recovery' | 'unreadable';
// `overview` is the last whole read, kept when the registry is busy, unreadable or needs recovery, and null with `no-registry` and `other-schema`.
// `readAt` is the last time that a whole read was known to be true: it is kept in every status, and null before the first one.
// `busy` leaves the status as it was; before any whole read, it is `live` with `overview: null`.
interface Message { status: Status; readAt: number | null; schema: { found: number | null; known: number[] } | null; overview: Overview | null }
interface Overview { waiting: Wait[]; stuck: Stuck[]; slots: Slots; running: Running[]; queue: Queued[]; closed: Closed[]; plans: PlanRow[] }

type Wait =
  | { kind: 'gate'; gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null }
  | { kind: 'orchestrator'; former: string | null; command: string }
  | { kind: 'setting'; file: string; problem: string } // `problem` is in the words of the console
  // `requires`: the prerequisites that are abandoned, with the cause `prerequisite` only. `since`: when the go was given.
  | { kind: 'plan'; repo: string; name: string; path: string; cause: 'changed' | 'prerequisite' | 'unreadable'; requires: string[]; since: number | null;
      problem: string | null; command: string }; // `problem` as in `Queued`; `command` starts an orchestrator on `repo`
interface Slots { total: number | null; holders: { address: string; plan: string }[] }
interface Queued {
  repo: string; name: string; path: string; since: number | null; // when the go was given
  wait: 'changed' | 'prerequisite' | 'setting' | 'no-slot' | 'unreadable' | null; // null: it can start
  problem: string | null; // what stops the read, with `unreadable`, or that the file is gone, with `changed`: in the words of the console
  requires: { name: string; state: string | null }[]; // the prerequisites not done; null: no go was ever asked for it
  next: 'nobody' | 'orchestrator' | 'restart' | 'human'; // `restart` and `human` are for the human
  told: number | null; // when the last `slot-free` was written, if it names the plan
}
interface Stuck {
  address: string; name: string;
  cause: 'failed-start' | 'interrupted' | 'decision' | 'failed-twice' | 'blocked' | 'question';
  run: boolean; // whether the session has a run, and so a page, as in `Closed`
  text: string | null; // the answer to apply, or the open points of the report
  gateOpen: boolean; next: 'orchestrator' | 'restart' | 'go' | 'session'; // `restart` and `go` are for the human
}
interface Running {
  address: string; name: string; type: string; state: string; interactive: boolean;
  turn: boolean | null; turnSince: number | null; background: number | null; inbox: number | null;
  plan: string | null; task: { state: string; failures: number } | null; integration: string | null;
  report: { version: number; verdict: string; stale: boolean } | null; last: { act: string; at: number } | null;
}
interface Closed {
  address: string; name: string; run: boolean; verdict: string | null; openPoints: boolean;
  range: { from: string; to: string } | null; duration: number | null;
}
interface PlanRow {
  repo: string; name: string; path: string; state: string; revision: string | null; starts: number; ceiling: number;
  run: { address: string; name: string; state: string; verdict: string | null } | null;
}

interface RunDetail {
  address: string; name: string; stored: string; observed: string | null; attempt: number; permissionMode: string | null;
  interactive: boolean; plan: { name: string; path: string }; revision: string; version: string; live: boolean;
  go: GateRow | null; launchedAt: number | null; closedAt: number | null;
  worktree: { path: string; branch: string; base: string; state: string } | null;
  task: { state: string; failures: number; start: string | null; checked: string | null; results: string; at: number | null };
  gates: GateRow[];
  integrations: { state: string; head: string; expected: string | null; merge: string | null; evidence: string | null; at: number | null }[];
  reports: {
    version: number; verdict: string; stale: boolean; precheck: string; acknowledged: boolean;
    fields: string; anomalies: string | null; detail: string; at: number | null;
  }[];
  events: { at: number; actor: string; act: string; object: string | null }[]; // the last one first
}
interface GateRow { gate: string; type: string; state: string; question: string; answer: string | null; note: string | null; at: number | null }
```

`results`, `evidence`, `fields` and `anomalies` are the texts of the registry, unread: the page reads them, and shows them as they are when it cannot.

## Signs

The states of a session, a plan, a task, a gate and an integration have theirs in `MARKS`. The live views add a second export, `LIVE_MARKS`, in the
same file, since a test refuses in `MARKS` what is not a state of a concept page.

| Sign and word | For |
| --- | --- |
| `●` Live, `✕` Disconnected, `↻` Needs recovery, `○` No registry, `≠` Other schema, `▲` Unreadable registry | the connection |
| `!` Start failed, `!!` Failed twice, `⇢` Decision to apply | the causes of a stuck session, beside `■` Interrupted of `MARKS` |
| `◆` Waits for you, `…` Waits for a plan, `≡` No free slot, `↑` Can start | a plan of the queue: the first when `next` is `human`, else its wait. One that can start is `↑` also when the orchestrator is gone |
| `✓` done, `▲` blocked, `?` question | the verdict of a report |
| `▲` open points | a closed run whose `done` report leaves some |

A value outside the vocabulary is the tone `unknown`, the sign `?`, and the raw word.

## Instructions, requests and notes

From schema 3, the registry keeps three more things: an **instruction**, a restriction that the human has confirmed for several sessions; a
**request**, which one session asks of another; a **note**, a fact pinned to plans. The console shows what is open now, not the requests
already closed; a plan that an instruction holds is in Queue only; a request that the orchestrator leaves without an answer for too long is in
Waiting for you, and so is a session that does not acknowledge an instruction in time. Where this section says something else than a section
above, it wins.

What it brings is on a page only when there is some: without an instruction in force, an open request or a note, there is no group and no
line for it. A registry of schema 2 has none, so it needs no word of its own.

### The schemas

The console reads four schemas: 2, 3, that of this section, 4, that of "Who pays" below, and 5, that of "The handover". So jorch can be installed
before or after the console is changed, and be upgraded while the console runs. Each one only adds to the one before. Schema 3: the tables `request`,
`note`, `note_plan`, `instruction` and `acknowledgement`, the column `session.noted`, and the type `instruction` of a gate. Schema 4: the column
`session.key_file`. Schema 5: the table `handover`. The observed states are the same in all four.

- Each schema has its lock: `content/registry.lock.json` for the last one, which `sync-registry.mjs` writes and `concepts-drift.mjs` compares, and
  `content/registry-<number>.lock.json` for the former ones, 2, 3 and 4, which no script writes again. The number in `meta.schema` says which lock a
  registry is held against: all the tables and the columns of this one must be there.
- `other-schema` is a number without a lock, or a table or a column that is missing. It comes with the number found, or null, and all the numbers
  known: `schema: { found: number | null; known: number[] } | null` in a `Message`.
- A table or a column that a schema has added is asked only of a registry whose number is this one or more.
- jorch upgrades the file in place, in one transaction, at the first command of the new version made while no run is live: with a live run, the new
  version refuses its commands (`live-run`) and leaves the schema as it is. The connection of the console stays open, and the next read sees the last
  schema. No page is empty in between.
- A former schema is given up, with its lock, by a later plan: when no registry that somebody still reads has it.

### Instructions in force

An instruction is in force when its `state` is `active` and its `ends` is NULL or still to come: jorch writes `expired` at its next look only, so the
clock decides, at each read.

**Its scope.** `targets` is a JSON list. `all`: every session, the orchestrator included. `repo`: the sessions whose repository is in the list. `plans`:
the sessions with a live run of a plan whose `id` is in the list. A list that cannot be read covers nothing, and is shown as it is.

**The group** "Instructions in force" comes right after Waiting for you, by `id`. Each entry says:

- `I<id>`, the words of the human, on several lines when they have several, and since when: `at`;
- to whom it applies: "every session, the orchestrator included", "every session of <repository>", or the plans, each with its repository;
- what it blocks, as below, and until when: its `ends`, or "until you lift it: say so in any session of jorch";
- each session of its scope that is not closed, with one of these: acknowledged, and when, if its row of `acknowledgement` has an `acknowledged_at`
  (jorch also writes a row with `refused_at` alone, for a session that it refused: this is no acknowledgement); "nothing to acknowledge", when its
  last report with `stale = 0` is `done`; "not acknowledged yet", which also stops its new work. Without any session: "No open session is in its
  scope."

| `blocks` | The page says that it blocks |
| --- | --- |
| `launch` | every start and resume of a session |
| `integration` | every landing on the trunk |
| `push` | every push, which jorch does not enforce |
| `all` | every act that starts, changes or lands work; jorch does not enforce it for a push |
| `none` | nothing: it is only to be read and acknowledged |

The gate that confirms or lifts an instruction has the type `instruction` and no plan. It is in Waiting for you as any other gate.

**In Waiting for you**, last, after the plans of the queue: one entry for each session that is late to acknowledge, once jorch has told the human
alone. An instruction in force is late for a session when the `notice` with `kind = 'instruction'`, the address of this session as `recipient` and
`I<id>` as `object` has `handled = 0` and `signalled = 1`. The entry is there while such a session also has a `notice` with `kind = 'late'`,
`recipient = 'H'`, `handled = 0` and its address as `object`: that one alone may have another reason. It names the session, each instruction that is
late, and since when, the `at` of the oldest of these `instruction` notices. It says to look at the window of the session, and that `jorch ack <n>`,
in a terminal, with the number of the `late`, takes the entry away. For the orchestrator, this `late` may be about something else as well, such as a
report that it has not read: its entry says so, and to read `jorch status` first. Several entries come by the number of their `late`. A session
observed `interrupted` or `failed-start` has none: it cannot acknowledge, and is in Stuck, or is the orchestrator to restart. A `late` for another
reason is not shown, as before.

### What an instruction holds

An instruction holds a start when it is in force, its `blocks` is `launch` or `all`, and its scope covers what is to be started or the living
orchestrator: jorch refuses an act by who does it and by what it touches. It refuses it to the orchestrator; the human is only reminded, but what they
start may then be refused its own work, so the page does not send them there. The first one by `id` is named.

- **A plan of the queue** is held when the scope is `all`, holds its repository or the plan itself, or covers the living orchestrator, even when the
  plan is in another repository. This wait, "Held by an instruction", comes in the table of "Slots and queue" after Prerequisite and before Setting.
  Who moves: "nobody until it ends: jorch refuses the launch to the orchestrator". The entry says which instruction, and until when. It is never in
  Waiting for you: the human holds it on purpose. `jorch status` looks at the scope of the plan alone, so it may say that a plan can start when only
  the orchestrator is covered: its launch is refused all the same.
- **An interrupted session** keeps its cause and who moves, and has one more line: "Your instruction I3 is in force: jorch refuses to let the
  orchestrator resume it", and until when. Nothing more is said: a closure or an abandon may be what comes next, and neither is refused.

The other causes of Stuck do not change. A failed start is cleared by any `jorch status`, and its plan is then in Queue, held.

Until the orchestrator has acknowledged an instruction that covers it, jorch refuses its launches and resumes too, whatever `blocks` is. The page does
not call this held: the orchestrator ends it by itself, and the group says "not acknowledged yet" beside it.

### Requests

A request is open when its `state` is `open`, whatever its deadline. Its `sender` and its `addressee` are `S0`, the orchestrator, or the address of a
session.

**The group** "Requests between sessions" comes between Running and Queue, by `id`: the oldest come first, and so do those that are overdue. Each entry
says `Q<id>`, its type (`question` or `act`), its text, what it is about when `object` is there, who asks, who must answer, since when (`at`), and its
`deadline`. From that instant on, the request is overdue, by the clock, and stays open. A session is said with its name and the plan of its last run. An `act` outlives
the session that asked it: a sender that is closed is said to be. When the one who must answer is the orchestrator and it is gone: "you: restart the
orchestrator".

**In Waiting for you**, after the plans of the queue and before the sessions that have not acknowledged: one entry for each `notice` with `kind =
'request-overdue'`, `recipient = 'H'` and `handled = 0` whose `object` is an open request, when the orchestrator lives. Several entries come by the
`id` of their request. jorch writes it once, when a request to the orchestrator is overdue. The entry says to tell the orchestrator, in its window, to
answer `Q<id>`, and that `jorch ack <n>`, in a terminal, takes the entry away once this is done. A request that is overdue for another session is told
to the orchestrator, and is not here.

The addresses are no links in this group nor in that of the instructions: the entry of each session, in Running or in Stuck, has it.

### Notes

A row of `/plans` has the notes of its plan, by `note_plan`, folded in one `details` whose summary says how many they are. Unfolded, it has the last five, the
latest first: who wrote it ("you" for `H`, else the session with its name), when, and its text. A note wakes nobody and waits for nobody: it is nowhere
else.

A note or a request has no greatest length, and each message is whole: the server cuts their texts after 4,000 characters, and the page says how many are
left out and that `jorch export` gives them.

### The new notices

None has a view of its own. `request` is the open request; `instruction` and `instruction-again`, which are for a session by its address, are the state of
this session in the entry of the instruction; `request-overdue` is the entry in Waiting for you when it is for the human. Those for the role `S0`, among
`request`, `answer`, `request-lapsed`, `request-overdue` and `instruction-over`, count in the inbox of the orchestrator, as those of before.

### What the server gives more

```ts
interface Overview { instructions: Instruction[]; requests: OpenRequest[] } // with what is above
type Wait = // two more kinds; `address` and `name` say in whose window to go: that of the orchestrator for a request; `since`: when it was asked, or given
  | { kind: 'request'; request: string; type: string; text: Cut; from: Party; address: string; name: string; notice: number; since: number | null }
  // `orchestrator`: whether the type of the session is `orchestrator`, also when another one has replaced it.
  | { kind: 'unacknowledged'; address: string; name: string; orchestrator: boolean; instructions: string[]; notice: number; since: number | null };
interface Queued { wait: 'instruction'; held: Held | null } // one more wait, after `prerequisite`; its `next` is `nobody`
interface Stuck { held: Held | null } // with the cause `interrupted` only
interface PlanRow { notes: { count: number; last: { id: number; from: Party | null; at: number | null; text: Cut }[] } } // `from` null: the human

interface Held { instruction: string; ends: number | null } // `I3`; null: until the human lifts it
interface Cut { text: string; left: number } // how many characters are left out
interface Party { address: string | null; name: string | null; plan: string | null; closed: boolean } // `address` null: the orchestrator
interface Instruction {
  id: string; words: string; scope: string; targets: string[]; blocks: string; // `targets`: the repository, or `<plan> (<repository>)`
  readable: boolean; // false: what it covers cannot be read, and `targets` then holds the text of the registry alone
  since: number | null; ends: number | null;
  sessions: { address: string; name: string; acknowledged: number | null; owes: boolean }[]; // `owes`: it must acknowledge, and has not
}
interface OpenRequest {
  id: string; type: string; text: Cut; object: string | null; from: Party; to: Party;
  since: number | null; deadline: number; overdue: boolean; next: 'addressee' | 'orchestrator' | 'restart';
}
```

### Signs of this section

| Sign and word | For |
| --- | --- |
| `■` In force | an instruction, as `instruction.active` of `MARKS` |
| `■` Held by an instruction | a plan of the queue |
| `◆` Open, `!` Overdue | a request; the first as `message.open` of `MARKS`, the second also in Waiting for you |
| `!` Not acknowledged | a session that is late to acknowledge, in Waiting for you |

Whether a session has acknowledged is said in words, without a sign, in the entry of the instruction.

### Left aside

The requests answered, withdrawn or lapsed, which `jorch request --list` gives; which session has read which note; the ideas, which are files of the
trunk; the request that another one follows; the acts that an instruction has refused; a session or an orchestrator that is late for another reason
than an instruction.

## Who pays

Where this section says something else than a section above, it wins.

With schema 4, `jorch start --api-key-file <path>` makes an API key pay for the orchestrator and for every session started after it. `session.key_file`
holds the path of the file of this key, never the key, and stays the same for the whole life of the session. NULL, or an empty text: Claude Code pays,
as it is set up. jorch cannot tell there a subscription from a key, and neither can the console.

**The words** are "API key" and "Claude Code account", always written whole, without a sign or a colour. "Paid by" is on each session of Running and of
Stuck, and in the header of a run. With schemas 2 and 3, where there was no choice, it is always "Claude Code account".

**The path never leaves the server**: it is in no answer, no message of the feed, no error and no line of its log. The console does not read the text of
a notice, where jorch writes this path too. One limit: what a session or the human has written, such as a report, a note or a question, is shown as it
was written, and would show the path if they had quoted it.

**The command that starts an orchestrator**, in "Restart the orchestrator" and in the entry of a plan that needs a new go, has
`--api-key-file <the same key file>` before `--replace` when a key pays for the new sessions. It is a place to fill, and the entry says so: the path is
in what `jorch export` prints, as the `key_file` of the orchestrator that the entry names. Without this option, the new orchestrator would change the
payer, and jorch would say so only once it is started.

A new session is paid as the last orchestrator is, of any repository, as `PAYER` in `src/launch.mjs` of jorch: one that is closed without a
`harness_id` never started, and does not count unless there was no other. Nor does one that is observed `failed-start`, which jorch clears before
it makes another start. The command that `jorch status` gives takes the payer of the last one in all cases, so it differs there.

```ts
type Payer = 'key' | 'claude'; // the words of `jorch status --json`
type Wait = // two kinds have one more field: the address of the orchestrator whose key pays for the new sessions; null: no key does
  | { kind: 'orchestrator'; keyed: string | null }
  | { kind: 'plan'; keyed: string | null };
interface Stuck { payer: Payer }
interface Running { payer: Payer }
interface RunDetail { payer: Payer }
```

Left aside: the payer of a closed session in Recently closed and in Plans, which the page of a run says; the notice `turn-failed`, by which jorch also
tells that a turn paid by a key ended on an error, in a live run or not, and that `jorch status` shows to the human.

## The handover

Where this section says something else than a section above, it wins.

With schema 5, a session whose context is nearly full can hand its job over to a new one: the orchestrator, or the session of a run. The row of
`handover` has the **outgoing** session, which keeps its job until the transfer, and the **incoming** one, which has no right before it. It is `open`,
then `transferred` or `given-up`, with a `reason`. All that follows is on a page only when there is some.

**Who holds the job.** The lease is held in the states `active` and `handing-over`. At the transfer jorch gives the new session the rows `run`,
`worktree` and `integration`, the requests, and the open notices that are for the job; some others close, and the open questions lapse. A gate, a
report, an acknowledgement and an event stay with the session of their time.

**An open handover** is said on the entry that each of the two sessions has in Running or in Stuck, and on the page of the run: "Handover in progress:
S3 is to relieve S2, which keeps its job until then." It goes on as long as `lost` in `src/handover.mjs` of jorch says so: the outgoing session is
`active`, in the same attempt; the incoming one is not closed, `interrupted` or `failed-start`; the deadline has not passed; and the human has not
decided on a failure of the run, whether or not the stop of that session has begun. Two reasons of `lost` are left
aside, both for an outgoing session that lives: a go withdrawn before its stop has begun, and a plan that is done. When it does not go on, the page
says that jorch gives it up by itself, at its next look.

- An outgoing session that is dead is not Interrupted while its handover goes on: jorch refuses to resume it. It is in Running, `◐` Handover in
  progress, and an orchestrator is then not gone.
- An incoming session is never Stuck, and never an orchestrator that is gone: nobody resumes it. It is in Running until jorch closes it. It has no
  inbox, and owes no acknowledgement: jorch keeps the instruction for it, and gives it at the transfer. When jorch cannot stop one that relieves
  nobody any more, it stays there, and the page names `jorch status`, which says why.
- An incoming run has no plan and no slot: the slots count the live runs, and there is one.

**A former orchestrator** is `relieved` and stays open until somebody closes it. It is in the last group, "Relieved", there only when it has an entry:
who relieved it, that it has no right left, and `jorch close <address>`. It is in no other group, and owes nothing. The gate `closure` by which the
new orchestrator asks to close it waits as any other, in the window of the one that asks, without a plan.

**A dead orchestrator** has two commands with schema 5: `jorch resume <address>` first, which keeps its conversation and its payer; then
`jorch start … --replace`, "only if that fails". The first one is there only for a session observed `interrupted`: one whose start failed, and a lease that is
`closed`, keep the second command alone. So does any registry before schema 5, since the jorch of that time refuses this resume.

**A handover given up.** The outgoing session goes on as before, unless it was given up because that session has ended or reported. From the second
one in a row, jorch tells the human by a notice `handover-failed` with `recipient = 'H'` and the session as `object`. While one of them has
`handled = 0` and the session is open, Waiting for you has one entry for the session, after the acknowledgements: how many times, the reason of the last one, and
`jorch ack <n>` for each of these notices, since jorch writes one more at each failure. The notice `context`, by which jorch asks a session for a
handover, and the notice of a handover given up that the session itself gets, are for its agent alone: they are nowhere on a page.

**Recently closed.** A session that was relieved says by which one, with a link, and one that never relieved another says so, with the reason: neither
has a verdict or a merged range to show. The name of the first one links to its address, which says who has the run now. A session that starts by a
handover counts its duration from the event `handover`, whose `object` it is.

**The page of a run** is at the address of the session that has it now. It follows the sessions that had it before, from one `transferred` row to the
one before: the launch is that of the first one, and the go is looked for before it; the gates, the reports and the events are those of all of them.
Each gate and each report says of which session it is, since each session counts its reports from 1. The worktree and the branch keep the name of the
first one, and the page says so. The address of a former session answers `{ movedTo }`, and its page links to the session that has the run.

`interactive` of the session that took a run over is also 1 when the human wrote in the former one, or when jorch cannot tell.

`handover.reason` is shown as it was written, as text. `handover.note`, which an agent writes for the next one, is never read.

| Sign and word | For |
| --- | --- |
| `◐` Handover in progress | an outgoing session that is dead: `session.handing-over` |
| `⇄` Handover given up | the entry that waits for the human |

```ts
interface Overview { relieved: Relieved[] } // one more group
interface Relieved { address: string; name: string; by: string | null; command: string }
interface Handover { role: 'outgoing' | 'incoming'; other: string; goesOn: boolean }
type Wait = // the orchestrator has one more field, null when there is no resume to try; and there is one more kind
  | { kind: 'orchestrator'; resume: string | null }
  | { kind: 'handover'; address: string; name: string; times: number; reason: string | null; notices: number[]; since: number | null };
interface Running { handover: Handover | null }
interface Stuck { handover: Handover | null }
interface Closed { handover: { role: 'outgoing' | 'incoming'; other: string; reason: string | null } | null }
type RunAnswer = RunDetail | { movedTo: string }; // of /api/runs/<address>
interface RunDetail { former: string[]; handover: Handover | null } // `former`: the first one first
interface GateRow { session: string } // and so has each of `reports`
```

Left aside: the note of a handover, which `jorch takeover` gives to the next session; the questions that a transfer has lapsed; the size of the
context of a session.
