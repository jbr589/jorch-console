# Live views: what they show, and how they read the registry

The console has four views on the registry of jorch, Sessions, Run, Plans and Costs, and one on the files of the trunks, Ideas. They only read.
It also has [a screen in the terminal](#the-terminal-screen), which reads the same and runs one command of jorch, on a key or a click of the
human.
This page is their specification, for who works on the console; to use it, read the [README](../README.md).

The reader wants five answers without asking anybody: what waits for me, what is stuck and who must move, what runs, what comes next, and what a
run gave.
From schema 7, the registry keeps what each closed session has cost: "Costs" shows it.

## Rules

- The console never writes in the registry and never creates a file or a folder in it. Outside a session, jorch takes its caller for the
  human: the server never runs the `jorch` command, and [the terminal screen](#the-terminal-screen) runs `jorch show` only, when the human
  presses Enter or clicks to open a window. As any command of jorch, it may write in the registry. The one other program that the console
  runs is git, for the two reads of "Slots and queue", the three of "Ideas", the one of "Costs" and those of "The acceptance", "Several repositories" and "The level asked
  for".
- A read is one bounded transaction, ended at once. A read left open makes the writes of jorch fail: a command after 5 seconds, a hook
  after 25.
- Every text of the registry is shown as text, never as HTML. No `innerHTML`, no request to a third party.
- A state is a sign, a word and a tone, never the tone alone. Signs and tones come from `app/concepts/marks.ts` only.
- The texts of the interface are in English. No name, path or extract of a real registry enters this repository: tests use made-up ones.
- Ceilings, which `scripts/size.mjs` looks at: 2,200 lines for `app`, `scripts` and `server` together, which is a warning, and 120,000
  bytes of compressed initial JavaScript, which is a failure: `npm run check` counts the lines, `node scripts/size.mjs --bundle`, after a
  build, the bytes. Live views are loaded on demand, and so are the concept pages with their text: no live page carries it.
- A new test must be able to fail: break the code for a moment, see it red, put the code back.
- The tests of `e2e` and of `test/server.test.mjs` run side by side. A test that needs a registry, a server or a folder makes its
  own; those of the pages without a feed share the preview and only read it; and none changes what another one reads, such as
  `process.env`, a mocked clock or `dist`.
- `npm ci` comes first in a new checkout. The browser tests take free ports only: two suites pass side by side on one machine, each on its own
  checkout and its own built site.

## What is copied from jorch

Two things come by a script from a checkout of jorch, and are never edited by hand: the concept pages, taken as they are on its
`origin/main`, and the description of the schema, taken at the commit that you give. Fetch first.

Before a release of jorch, its `main` is behind its `dev`, which has the pages of the version that goes out. They are then taken from a commit
of `dev`, through a temporary clone whose `origin/main` is that commit:

```sh
git clone --no-checkout <checkout of jorch> <temporary folder>
git -C <temporary folder> update-ref refs/remotes/origin/main <commit of dev>
node scripts/sync-concepts.mjs --from <temporary folder>
```

Until `main` has caught up, `concepts-drift.mjs` on the checkout tells a difference and advises a sync: do not run it, since it would bring the
older pages back.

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
cp content/registry.lock.json content/registry-10.lock.json   # read it too in server/registry.mjs
git -C <checkout of jorch> rev-parse HEAD                    # the commit of the installed jorch, when that checkout is the one installed
node scripts/sync-registry.mjs --from <checkout of jorch> --at <commit>
npm run check && npm run build && npm run test:e2e
```

The script takes `observedState` from `src/observed.mjs`, or from `src/launch.mjs` at a commit of jorch that has not that file. It gives it no
trial: see "Observed states".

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

`interrupted`, `failed-start` and `waiting` are not stored: each reader works them out, as `observedState` in `src/observed.mjs` of jorch,
with `isAlive`, `holds` and `asks` in `src/hold.mjs`.

- A process is kept as a JSON text `{pid, starttime, boot_id}`. It is alive when `/proc/<pid>/stat` gives the same start time (field 22 of
  the file, counted after the last closing bracket of the command name), its state is not `Z`, `X` or `x`, and
  `/proc/sys/kernel/random/boot_id` is the same.
- A reservation (`holder`, `deadline`) holds when its process is alive and the deadline, in milliseconds, is not past.
- `launched`: `failed-start` when the reservation does not hold, else nothing is observed.
- `active` or `reported`: with a `holder`, the reservation alone counts, else the `process`. When it is dead, `interrupted`. Otherwise
  `waiting` when a gate of the session is `asked` with `asks` above 0 and `tool_use` NULL, or `dialog` is not NULL (the harness shows a permission or
  a question). A gate with a `tool_use` has its answer: it stays `asked` until jorch has judged it, and makes no session `waiting`, on Sessions, Plans or
  the page of a run. Here the console leaves jorch, whose function still says `waiting` until the answer is judged. jorch also reads the conversation to tell that a dialog is over; the console reads the column only. A gate `asked` with `asks = 0` is a go
  or a closure that is only announced, in writing and without a question on screen: it waits for nobody, so it makes no session `waiting`, on
  Sessions or on the page of a run. jorch takes the written yes to one from an orchestrator alone; the page of a run follows the same rule for any
  session.
- Any other stored state: nothing is observed.

**A gap, with schema 10.** jorch keeps in the table `trial` the trials of the work of a run. The console reads neither that table nor
`gate.trial`, so it does not follow the trials of jorch 0.3.0, on purpose:

- A run shows its work to try before it asks its question, and jorch says `waiting` of it meanwhile. As long as no question is asked, the
  console gives such a run the state that the rest of its row gives: it is not said to wait for the human, on any page or in the terminal
  screen, nor counted so in "Slots and queue".
- There is no list of the trials, neither of one put off before the merge nor of one left for after it.
- A run whose trial is put off and whose harness is dead is in Stuck, "Interrupted", and next is the orchestrator. jorch asks nothing of the
  orchestrator for it (`putOffTrial` in `src/pending.mjs`), and leaves it at rest until the human tries.

The slot of such a run is in "Slots and queue". `jorch status` lists the trials, and has the true count of the slots.

A death does not change the file: processes are looked at again every 5 seconds. So are `config.json`, `usage.json`, the time of day, on which the
ceiling of "The Claude quota" depends, and the repositories of "Slots and queue".

## Slots and queue

As `src/slots.mjs` of jorch works them out, but for the slot of a run whose trial is put off. Nothing of it is stored, but the plans, their
gos and the live runs.

- **Slots.** Each `run` with `live = 1` holds one, whatever the state of its session and its repository: a run that is dead, has reported or waits
  for an answer keeps its slot. Here the console leaves jorch 0.3.0, which gives back the slot of a run whose trial is put off while nothing
  works there (`slotRuns`): the console may show more slots held than there are, or say that a plan waits for a free slot when it can start.
  `jorch status` has the true count. Their number is `slots` in `config.json`, in the folder of the registry, a whole number above 0. It is 3 without
  the file or without the key. Any other content, or a file that cannot be read, is a setting that cannot be read: the number is then unknown.
  More slots may be held than there are: the human may launch over the number, or lower it. A `config.json` that is not a file, such as a
  FIFO, is not read.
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
| No slot | as many slots are held as there are, or more | nobody as long as it ends by itself, else as below |
| Ceiling | the ceiling of the day holds the launches, as "The Claude quota" says | you: write to the orchestrator, which then asks you. Nobody after your "wait" of the day: the plan waits for tomorrow |
| None: it can start | nothing above | the orchestrator |

**Who frees a slot.** A slot is free once the session of its run is closed, which the orchestrator does after the report. A run that goes on comes to its report by
itself. One that holds a slot and does not go on is one of these:

- it waits for the human: its session is observed `waiting`, or is in Stuck with "you: its plan needs a new go". An answer that jorch has not judged yet still
  counts, for a second or so: a gate of the session is `asked` with `asks` above 0 and a `tool_use`, and the session, `active` or `reported`, is not dead,
  though it is no longer observed `waiting`. A dead one is in Stuck, and counts as its cause says;
- it waits for the orchestrator: its session is in Stuck and the orchestrator is who moves, or it is `reported` with the verdict `done`, and is to be closed,
  or jorch is closing it, as in "A run that jorch is closing".

The first line that is true says who is next:

| Next | When |
| --- | --- |
| you, for the runs that hold the slots | those that wait for the human are as many as the slots, or more |
| you: restart the orchestrator | it is gone: nobody closes a run without it |
| the orchestrator | the runs of either kind, each counted once, are as many as the slots, or more |
| nobody | nothing above |

A run counts in neither kind while it is in Stuck for "failed twice", unless its session is observed `waiting` or has an answer that jorch has not judged
yet: else its session asks its question by itself. One whose resume an instruction holds counts as waiting for the orchestrator, on
purpose: its entry in Stuck names the instruction. The sign stays `≡` No free slot, and the plan has no entry in Waiting for you:
the runs have theirs, but for a dialog, which the page does not see, and for an answer not judged yet.

What the page says of these acts holds with several repositories, where two plans may have the same name:

- A plan file is changed or put back on the trunk by a commit of the human: jorch lets no framing land the file of a plan that is queued.
- A new go is asked by an orchestrator of the repository of the plan only. The page never gives a command that closes an orchestrator of this repository.
  The server compares the repository of the plan with that of the last orchestrator, the one of the lease, and the page says one of these:
  - the same, and it is there: "You: tell the orchestrator, S1 MAIN, in its window: ask a new go for <plan>.";
  - the same, but it is gone, or its window is gone while it hands its job over: "You: once the orchestrator is back, tell it, in its window: ask a new go
    for <plan>." When it is gone, the entry "Restart the orchestrator" above says how;
  - another one: "You: the last orchestrator is on another repository. Start one on this one, with this command, which closes the other one, and tell it:
    ask a new go for <plan>.", with `jorch start <repository> --permission-mode <mode> --replace`. The server makes the command as that of "Restart the
    orchestrator".

  The answer "Not now" withdraws the go already given, and the page says so.
- `jorch gate withdraw` takes the name of a plan, prefers the repository of the last orchestrator, and may so stop the run of another plan. The page
  speaks of it only where a go cannot be asked, for an unreadable plan and for one whose file is gone: "If it is gone for good, withdraw the go with
  this command. Look on Plans first: with a plan of the same name in another repository, it may withdraw the go of that one.", then
  `jorch gate withdraw <plan>`.

When the orchestrator is gone, "the orchestrator" becomes "you: restart the orchestrator", as in "Stuck". What cannot be read of one plan changes
nothing for the others, except after a call given up, as below, and nothing for the state of the connection.

One limit is left aside on purpose. jorch launches a plan by its name and prefers the repository of the last orchestrator, so a plan of another
repository that can start is refused, or another one is taken for it, when a plan of the same name exists elsewhere. The console says "the
orchestrator" there too, as `jorch status` does: it is for jorch to settle, and the orchestrator sees the refusal.

**The two reads of git**, after the transaction and never in it, in the repository `plan.repo`:

- `git rev-parse --verify --quiet refs/heads/<trunk>:<path>`: the revision of the file on the trunk. The exit code 1 says that there is none, the
  file or the branch;
- `git cat-file blob <revision>`, only when the file has not changed: the text that the human has authorized, of which two things are read: the line
  `requires` of the header, a list of ids separated by commas, and the level that it asks, as "The level asked for" says. As for jorch, CRLF
  counts as LF, and the spaces around an id do not count. A revision never changes: it is read once. A text without the line `requires` in its
  header is unreadable. jorch reads the whole plan, and also holds one that its
  present version would refuse: the console leaves this aside on purpose.

git gets none of the `GIT_*` variables of the server, but `GIT_OPTIONAL_LOCKS=0` and `GIT_NO_LAZY_FETCH=1`: it writes nothing and asks no
network. A call is given up after 3 seconds, far more than a busy machine needs, since a plan said unreadable by mistake would call the human for
nothing. The server waits while git runs: after a call given up, all the plans of this repository are unreadable, without a call, for one minute.

**The notice `slot-free`** tells the orchestrator that plans of the queue can start or wait for the human. The `object` of the last one, open or
closed, lists them by `plan.id`, separated by spaces: `<id>` or `<id>:<code>`. Its `at` is when it was written, which does not
say that the orchestrator has read it. A go that could start at once is told by another notice, so a plan that can start may be in none.

## The Claude quota

As `src/quota.mjs` and `src/ceiling.mjs` of jorch work it out, from `usage.json` and `quota` of `config.json`, in the folder of the registry,
and from the registry. The console writes none of them, and every share that it gives is what is used, never what is left. Days and midnights
are those of the clock of the machine of the server.

- **The file.** `usage.json` holds the window of the week, `seven_day`, that of 5 hours, `five_hour`, or both. No file: nothing is read yet.
  One that is not a file, cannot be read, is not JSON or does not hold a reading is said with what is wrong, and changes nothing else.
- **The line of the week**: the time of the reading, the share used, the points of it used today, and the reset. After midnight without a new
  reading, nothing of the new day is used. Once the reset is past, the page says that the week was reset and that nothing was read since.
- **Out of date**: a session without an API key has ended a turn, a `Stop` of the newest events, more than one hour after the reading; one
  that ended less than 2 minutes ago does not count yet. When the reading is of a former day, the part of today and the ceiling are unknown.
- **The window of 5 hours**, when there is one: the share used and its reset, or that it was reset and not read since.
- **The ceiling of the day**: `start + (100 - start) × (end - start) / (reset - start)`, from what was used when the day began, `end` being the
  next midnight or the reset. It is passed from the share that equals it, unless the quota is unknown.
- **No ceiling**: an API key pays for the new sessions, as the last orchestrator is paid, or `quota` is `"none"`. A `quota` that is anything
  else, or a `config.json` that cannot be read, applies no ceiling, and the page says why.
- **The gates that count** are the `arbitration` gates of subject `usage` about today, `decided`, whose answers have the act `over` or `set`:
  - a correction, `set`, gives the ceiling of the day until a reset of the week later than both its answer and the midnight of the day; 100 is
    no ceiling. It takes the place of an answer decided before it. A later `keep` takes it back;
  - a yes, `over`, holds until midnight; a "wait", `wait`, until midnight or a reset of the week after it. A "wait" also holds when the quota
    is unknown or its setting is wrong.
- **What holds the launches**: a "wait", or a ceiling that is passed without a yes.

The lines, under the one of the slots and the closure agreed ahead, use the words of `jorch eta`: "Claude quota, read at 17:29: 38% of the week used, 1 point of it today;
reset 31 Dec 2026, 12:00", then "Today's ceiling: 43%", with ", passed", "as you set (G5)", "you said to go on until midnight (G7)" or "you
said to wait until tomorrow (G7)" where it holds.

## Sessions

Six groups, always in this order, each with its count: Waiting for you, Stuck, Working, At rest, Queue, Recently closed. An empty group says so in one
line. A session is in only one of Stuck, Working, At rest and Recently closed, and an orchestrator that is gone is in none of them.

**Long texts are folded.** A question, the open points in Stuck, the text of a request and that of a go or a closure only announced show ten lines when they are longer,
then a button "Read all", which says in `aria-expanded` whether the text is open, and which is "Fold" once it is. It is the height of the text in the window
that counts, so a text that fits has no button, and one that wraps to more than ten lines on a narrow screen has one there only. The text stays whole in
the page, for the search of the browser and a screen reader. The answers of a question and its command are always shown whole, as are the words that give
an announced go. What the reader has opened stays open at each message, as long as its entry is there. The button, a word of the console, is under the
quote, after the answers for a question. The page of a run and the notes on Plans fold nothing.

**On a wide screen**, from 1200 px (75rem), the entries of Stuck, Working, At rest, Queue and Recently closed are in two columns, read row by row in the
same order, and no text of the page is wider than 75 characters. Waiting for you stays in one column. Under this width, everything is in one column.

**Waiting for you.** Nothing else may enter this group: an entry that does not wait for the human is a defect, as is a missing one of those
that this page describes. It is not all that waits for the human: what it leaves out is under this list. In this order:

- One entry when the setting of the slots cannot be read: the path of the file, what is wrong with it, and that the orchestrator launches nothing
  until it is corrected.
- One entry when the orchestrator is gone, as below.
- One entry for each `gate` in the state `asked`, with `asks` above 0 and `tool_use` NULL, whose session is observed `waiting`: who asks, type, the question and its
  answers, the command that shows the window where to answer, `G<id>`, plan (some gates have none), and since when: `asked_at`, as
  "A question, and its answers" says. A gate with a `tool_use` has its answer: it stays
  `asked` until jorch has judged it, and no longer waits for the human.
- One entry for each session in Stuck with "you: its plan needs a new go", as below. No notice of jorch asks it of the human. The entry says the session, its plan, the
  repository of the plan, that nothing of this run goes on without a new go, and that it keeps its slot. It gives two ways out: have a new go asked, as in "Slots and
  queue"; or give the run up with `jorch abandon <address>`, which closes the session, frees the slot and keeps the branch. The second one is also what is left when
  jorch refuses the new go because the file of the plan has changed since the run started. There is no entry once the new `go` of the plan is asked in a gate above, or
  has its answer and is not judged yet. An abandon withdraws the go before it stops the session: the entry may be there for the half a minute that this takes at most,
  and it stays if the session could not be stopped, since the same command is then to be run again.
- One entry when plans of the queue wait for you because of the ceiling of the day, and no question of jorch about it is on screen or being
  judged: the plans, that what runs goes on, and that you write to the orchestrator in its window, or do so once it is back, which then asks you
  whether to launch. With its window there, `jorch show <address>`. No entry after your "wait".
- One entry for each plan of the queue that only an act of the human can start, in the order of the queue: Changed, Unreadable, and Prerequisite
  when one of them is abandoned. It says the plan, its repository, what is wrong, what to do as in the table
  of the waits, and since when it has its go. Three exceptions: a plan that waits for the setting, whose entry is above; and, for Changed and
  Prerequisite only, one whose new `go` is asked in a gate above, and one whose new `go` has its answer and is not judged yet, a `go` gate of the
  plan still `asked` with a `tool_use`. An unreadable plan keeps its entry: jorch reads git to take and to judge the answer.

**A go or a closure only announced** is no entry, and is in no count: not in the number of the title, of the banner, of the menu or of the title of the tab,
not in "Oldest question", and a screen reader is not told of it. Since nothing else counts this new go, the entry of a plan that needs one, or
of a stuck run that does, stays while the go is only announced, with all its text, for a reader who wants the question instead. While the go is
shown below, the entry has one more line: "Its new go is announced: G12, below."

**Announced gos and closures**, under the list, in the same section: a title of level 3, "Announced, waits for nobody: 1", then a list named by it. One entry
for each `gate` in the state `asked` with `asks = 0` of the orchestrator, by `id`. It is shown only while its session is the orchestrator that
is there, with a window: also while it hands its job over alive, since jorch still takes the yes there, but not once it is dead, relieved or
not. It leaves once the gate is `decided` or `lapsed`: jorch lapses an announced closure once each of its sessions is closed, however it was
closed. An entry has a title of level 4, who announced it, with the pill `◇` announced, and no
thick edge; then the text of the go, in a quote when it is the go of a need, as "What a session wrote" says; `G<id>`, the plan or "none", since
when (`asked_at`), and the repository as for the entry of a gate. It has no answers. It says: "No question is on screen. To give this go, write
“yes to G12” in the window that this command opens: a bare yes counts only for the last message there.", with `jorch show S1`, a command apart.
A closure has its question, as jorch words it, which names the sessions one for each line, then `G<id>` and since when, without a plan; it says "To
close, write “yes to G12” …" in the same way. With nothing announced, neither the title nor the list is there. One limit is left aside: once the file of the plan has changed on the trunk
after the announcement, jorch refuses the yes, and the go is still shown as announced.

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
- what only the human can settle for the push of a trunk, which is in no table that the console reads;
- a gate that has its answer, until jorch has judged it, and one of a dead session that another one is to relieve, until the handover is over.

Neither the page nor `jorch status` tells of a question written as plain text, or of a turn that failed without a live run and without a key.

The other notices for the human are covered: `gate-waiting` by the entry of its gate, or, when its session is gone, by what says to resume or to
restart it; `request-overdue`, `handover-failed` and the `late` of an instruction as the sections below say.

**Stuck.** Sessions that are not closed, orchestrators excepted. The first cause that is true is shown:

| Cause | Rule | Who moves |
| --- | --- | --- |
| Start failed | observed `failed-start` | the orchestrator |
| Interrupted | observed `interrupted`, and not a run that jorch is closing, as below. With a gate still `asked`, `asks` above 0, without an answer: "its question cannot be answered until it is resumed". Else, with one that has its `tool_use`: "Its question has your answer, which jorch has not counted yet." | the orchestrator, or you as below |
| Decision to apply | an `arbitration` gate of the session is `decided` with `executed = 0` and the `decision` `withdraw` or `abandon`, as `pendingArbitration` in `src/gates.mjs` of jorch. No other is to be applied: a choice or a free decision has none, and after `deliver`, the yes to deliver findings, the run works | the orchestrator |
| Failed twice | the run is live, its plan is not `no go`, its task is `failed` with `failures > 1`, and no `arbitration` gate of the session with an empty `subject` is `asked` or `decided` | the session |
| Report blocked, Report question | the last report with `stale = 0` has this verdict, and no gate of the session is `asked` with `asks` above 0, with its answer or without: an announced go hides neither | the orchestrator, or you as below |

**You: its plan needs a new go.** This is who moves for Interrupted, Report blocked and Report question when the run is live and its plan is `no go`: jorch refuses to
resume it, to merge it and to close it, and tells it to report blocked. Waiting for you says what to do. It is the orchestrator all the same when the human has
already decided what becomes of the session, and nothing has applied it yet (`executed = 0`): an `arbitration` gate as in "Decision to apply", or the last `closure` gate
of the session, `decided` with the `decision` `close`. The second one counts only when jorch can close on it: the session is `reported`, with a report that has
`stale = 0`, and it is not both `interrupted` and in a turn (`turn = 1`). Else jorch refuses the closure, and only the human can move: a report sent back after
the answer, or a harness that died before its turn ended. One limit is left aside: jorch also refuses it when the human has written in the session after the answer, which the
registry does not say.

**A run that jorch is closing** is not in Stuck, whatever its cause would be: its work is over, only its closure is left, and jorch stops its harness before
it writes `closed`. It is in At rest with its stored state, so on Plans and on its page too, without a background task, whatever the row says: its process is
dead. The console copies this rule from `SETTLED` and `unseen` in `src/pending.mjs` of jorch, and no more. All of this is true:

- the session is observed `interrupted`, and has a live run whose plan is `running` or `done`;
- it is `reported`, `turn` is 0, and no notice `closure-needed` with its address as `object` is left to handle;
- a `closure` gate of it has the `decision` `close` with `executed = 0`; or its plan is `done`, its last report with `stale = 0` is `done` and
  `acknowledged`, and no gate of it is `asked`;
- `session.deadline` is not past; or it is NULL and the orchestrator is there. jorch sets it to ten minutes after it first sees the end, and it is the
  `jorch wait` of the orchestrator that looks: without one, nobody would set it.

Once this no longer holds, the session is back in Stuck, Interrupted. One limit is left aside: a run whose plan is `no go`, a talk or a framing stay in Stuck
as before, while jorch closes them too. jorch never sets this time for such a run, and for a talk or a framing it depends on its version: a lost closure might
then never be seen.

When the orchestrator is gone, "the orchestrator" becomes "you: restart the orchestrator". A first failure, a refused integration, a report to
read and a notice are ordinary work: they show in Working or At rest.

**Working and At rest.** Which of the two, and the state shown, are in "The cards of Sessions". First, under the title of Working, one line for the slots: "Slots: 2 of 3, held by S2 (pruning), S3 (sowing)", in the order of the runs, with "unknown" for a
number that cannot be read, and without holders when there are none. Without an overview, the line is "Slots: unknown". Then the lines of "The
Claude quota", or "Claude quota: unknown" without an overview. The addresses there are no
links: the entry of each holder, in Working, At rest or Stuck, has it.

On a card, the line of a plan whose run is live and whose `state` is `no go` has the pill of this state after the name. A session that was opened again after
its run was over, `live` not 1, has "Plan: <name>, its run is over", and no line for the task, the integration or the last report: they are those of the former
work, and are on the page of the run, whose link stays, on the card and in Waiting for you. In Stuck, the line of the plan says the same.

Then the other sessions that are not closed, several runs at once included, the living orchestrator included: the state shown, name,
type, the last sign of life, turn (`turn` is 1, 0, or NULL for unknown) and since when (last `event` with `act = 'UserPromptSubmit'` and the session as `actor`), number
of background tasks (`background` is a JSON list, or NULL for unknown), `interactive` only when it is 1, last act (the last `event` with the
session as `actor`,
`listen` and `deliver` left out: a waiting command writes them by itself) in words, and its time. The words are those of each act that a session writes by
itself or by a hook of jorch, such as "prompt received" for `UserPromptSubmit` and "turn ended" for `Stop`, listed in `app/sessions/acts.ts`; an act that
the page does not know is shown as it is. For a run: plan,
task and failures, state of the last integration, last report, whatever its `stale`. A last report with `stale = 1` was sent back, or the
session has gone on since: it is at work again, and the page says "it no longer counts" beside the verdict. For the orchestrator: its inbox, the number
of `notice` rows with `recipient = 'S0'` and `handled = 0`. Unknown is written "unknown", never "idle".

**Queue.** One entry for each plan of the queue, in its order: name, path, repository, since when it has its go, what it waits for and who moves,
with what is wrong when it is unreadable. What to do is said in Waiting for you only: by the entry of the plan, by the gate of its new go, or, for a plan that waits for a slot, by the entries of the runs.
Until the answer to this gate is judged, a second or so, Queue still says "you". A prerequisite that is not done is named with the state of its
plan, or "no go asked" when it has no row. When the last `slot-free` names the plan: when this notice was written, without a word on who has read
it. The files that a plan shares with a live run are not said: `jorch status` does.

**Recently closed.** The five sessions closed last, orchestrators excepted, the latest first. When there are more, the title says so, "Recently closed:
the last 5 of 9", orchestrators left out of both numbers. Each entry says when it was closed, and, when it is not an ordinary closure, beside that time:
"never started", for a session without `harness_id`, since no harness ever said anything of it; else "abandoned", when the last `event` with `act`
`abandoned` or `reopen` and the address as `object` is an `abandoned`. A session that was abandoned, opened again, then closed in the ordinary way is
not "abandoned". Then: verdict of the last report with `stale = 0`, merged
range (`expected..merge` of the last `integrated` integration of the session), duration (from its first `event` `launch`, `talk` or `frame`,
with its address as `object`, to its closure), and "open points" when a `done` report leaves some: its field `Open points` is something else
than `none` or `n/a`, with or without a final full stop, in any case. For a run, it links to the report. It is not counted in "Waiting for you". For a
session that never started or was abandoned, "Verdict: none" and "Merged: none" are not said; a verdict or a merged range that there is stays.

The closure of a session is `session.closed_at`. A session closed before the registry kept this time comes after the others, without a duration.
An address says nothing of the order of the closures.

In every group, a session links to `/sessions/<address>` only when it has a `run`, live or over: a talk, a framing and an orchestrator have no
page.

## The terminal screen

`npm run terminal` shows one screen, from the value of `readOverview`: the five numbers with the signs and words of Sessions; then FOR YOU,
WORKING with the slots, and QUEUE, one line each; then the detail of the chosen line; then the keys, with the state of the read and its time.
WORKING holds the stuck first, then what works, then what is at rest. It needs Node and the checkout only, no package and no build.

Three files: `server/screen.mjs`, pure functions from an overview, a choice, a size and a time to lines of text; `server/terminal-reads.mjs`,
the reads, in a thread of their own, since a read may wait for SQLite or git; `server/terminal.mjs`, the keys, the drawing, the thread and the
window.

### The lines

| In the overview | Line | Enter opens |
| --- | --- | --- |
| `waiting`: `gate` | FOR YOU; the session has no line in WORKING | its session |
| `waiting`: `no-go` | FOR YOU; the session has no line in WORKING | the orchestrator in `tell`, who asks the new go; without one, nothing |
| `waiting`: `plan` | FOR YOU; the plan has no line in QUEUE | the orchestrator in `tell`; without one, nothing |
| `waiting`: `ceiling` | FOR YOU; its plans stay in QUEUE, and the orchestrator in WORKING | the orchestrator in `tell`; without one, nothing |
| `waiting`: `request`, `unacknowledged`, `handover` | FOR YOU; the session stays in its group, since its own work goes on | the session in `address` |
| `waiting`: `orchestrator`, `setting`, `repository`, or an unknown kind | FOR YOU | nothing: the detail has the command, if any, and never the address in `former`, whose window is gone |
| `announced` | FOR YOU, after the others, in no number | the session in `address`, where the human writes the yes |
| `stuck`, `running` | WORKING, in three groups: stuck, `works`, the others at rest | its session |
| `queue` | QUEUE | nothing |

Two gates of one session are two lines. A session that a `gate` or a `no-go` names has no line in WORKING, whatever other entry names it; when
it is stuck, the detail of that line says why, and it does not count in "stuck". A session of `running` whose state is `waiting` without a
`gate` of its own has a prompt on its screen: it stays among those at rest, with the sign of `session.waiting` and words that send the human to
its window. A plan and a session are matched by what the overview gives: the address, and for a plan its `repo` and its `name`. An address is
opened only when it is `S` and digits.

The sign of a line is that of its group (`group.*` of `app/concepts/marks.ts`), with the state in words, except `session.waiting` as above and
`gate.announced` for what is announced. A silent session, or one whose turn is unknown, has the sign of the group at rest. Each number counts
the lines of its group; it is `?` when the group was never read, or is empty at a read that is not the present one.

The time at the right is the `since` of an entry of FOR YOU, else the last sign of life of its session; a plan of the queue has none. The
detail says what the human has to do, the commands first, then the texts; it takes half of the height at most. When it is higher, it is
scrolled, and its last line says whether there is more above, below or both, and how to see it. It goes back to its top when another entry is
chosen, and stays where it is when the same one is read again. The rows of a command that is partly out of sight are left blank, unless it is
higher than the detail, so that no part of it is taken for the whole.

### Keys, mouse, windows and reads

The arrows, `j` and `k` choose a line, `d`, down, and `u`, up, scroll the detail by one line, `m` turns the mouse off and on, `q` and Ctrl+C
leave, and several keys received at once all count, up to what opens a window. The choice stays on its entry when the lists change; when that
entry goes, on the line that takes its place.

Enter, or the mouse as below, runs `jorch show <address>`, without a shell, with the terminal on its input and output and its error stream
kept. Before it, the registry is closed, the terminal is put back as it was, and the keys are no longer read; a git that a read waits for is ended. The screen comes
back once `jorch` ends, which is when the human detaches from tmux, with Ctrl+b then d, or at once when the terminal is already inside the
tmux of jorch, where `show` only changes the window. It is then read again, and nothing is shown as live until that read has come. When jorch
refuses or is not found, a line says why, in its words when it gave some.

The registry is looked at every second, read when it has changed, and every 5 seconds in any case; nothing is read while a window is open. The
statuses are those of the server, `busy` included, with their words; the lists last read are kept or dropped as the server does, and are
titled "as last read". A read that does not answer for 20 seconds is said `Disconnected`.

### The mouse

The mouse is on at the start, and the line of the keys says which it is: `m mouse: on` or `m mouse: off`. The screen asks the terminal for the
clicks and the wheel only, in the SGR form (`ESC [ ? 1000 h` and `ESC [ ? 1006 h`), never for the movements. No event of the mouse is read as a
key, those of the old form included, which are dropped.

- **A left click** on a line of the lists chooses it; on the line already chosen, it does what Enter does. It counts at the release, on the line of
  the screen where it was pressed, if the entry drawn there at the press is still drawn there. A click elsewhere, with another button or with a
  modifier key, does nothing.
- **Two clicks** on the same line of the screen, less than half a second apart, open the entry that the first one chose, even when that choice has
  moved the lines; if that entry has gone, they open nothing.
- **The wheel** over the lists moves the choice by one line, as an arrow does; over the detail, it scrolls it by one line. Steps less than half a
  second apart all act where the first one did, even when the detail has come under the pointer.

A touch counts only if the terminal application sends it as a click.

To copy a command, press `m`: the terminal then selects text as it does without the console. A command of the detail is drawn from the first column,
in one go, and the terminal wraps it by itself, so that it is copied as one line even when it takes several rows. One that is higher than the detail
is cut and indented as with the mouse, and a selection copies its rows apart. What has not changed on the screen is not written again, so that a
read does not undo a selection in the detail. While the mouse is off, many terminals turn the wheel into arrows, which choose another line.

Before a window opens, the mouse is turned off, and what comes for 100 ms at least is dropped, so that no event of the mouse reaches the window;
`q` does the same before it leaves. However the screen ends, the mouse is given back.

### The terminal

From 60 columns and 20 lines, the last column is left free, a command drawn with the mouse off excepted, and nothing overflows: a character
of two columns counts as two, and an emoji that a terminal may show in parts counts as all of them. A line of the lists is cut with `…`, the lists scroll to keep the chosen line in sight, and
the numbers, or the keys and the state, take two lines where one is not enough. Below that size, one line asks for a larger terminal, and the
mouse, `m`, `d` and `u` do nothing.

Control characters, escape sequences, marks of direction and characters of no width are replaced before a text of the registry is drawn. A state
is a sign and a word; the colours are among the 16 of the terminal, and `NO_COLOR` takes them away. However the console ends, by a key,
SIGTERM, SIGHUP, SIGINT, SIGQUIT or an error, the former screen, the cursor and the settings of the terminal are back. Without a terminal on its input and its output, it
says so on one line and exits with 1.

Left aside: answering a question from the screen, the Claude quota, the instructions and the requests that wait for nobody, the closed
sessions, the former orchestrators still open (`relieved`), the closure agreed ahead (`ahead`), the plans that are not in the queue with their
notes (`plans`), ideas, costs, a filter, a click that copies a command, clicks on the line of the keys, and a command installed on the
`PATH`.

## Run

One page for each session that runs a plan, with its steps in order: Go, Launch, Task, the gates of the run, Integration, Report, Closure. A step
not reached says so.

| Step | From |
| --- | --- |
| Header | `session`: the state shown, with the stored one when it is not the same, `attempt`, `permission_mode`, `interactive` when it is 1; `run`: `revision`, `version`, `live`; `plan`: `name`, `path`, and its `state` when it is `no go` and the run is live |
| Go | the last `gate` with `type = 'go'`, `decision = 'go'`, the plan and the revision of the run, decided before the launch. It belongs to the session of the orchestrator |
| Launch | `worktree`: `path`, `branch`, `base`, `state` |
| Task | `task`: `state`, `failures`, `start_commit`, `checked_commit`; `results` is JSON, `{"<commit>": {"green": true}}` or `{"green": false, "why": "<text>"}` |
| Gates | every `gate` of the session: `type`, `state`, `question`, `answer`, `note`, `decided_at`, `source`, `asks` |
| Integration | every `integration` of the run: `state`, `head`, `expected`, `merge`; `evidence` is JSON, `{"review": {"file", "verdict"}, "tests": {"files", "ran"}}`, with `"criterion": true` in `tests` when others had landed beside the branch and the criterion of the plan was run on the merge too, or `{"code", "reason"}` once refused; see also "What jorch 0.3.0 adds to the evidence", "Work of others taken out" and "The acceptance" |
| Report | every `report`: `version`, `verdict`, `stale`, `precheck`, `acknowledged`; `fields` is a JSON object of texts by label, `anomalies` a JSON list of texts, `detail` a text |
| Events | the last 200 `event` rows whose `actor` or `object` is the address, or whose `object` holds one of the gates above. A `gate-answer` event may name several, separated by a space |

A JSON text of another shape is shown as it is.

**A live run whose plan is `no go`** has in its header "Plan state", with the pill of the plan, and the sentence "Nothing of this run goes on without a new go of
its plan." The sentence is not there once the human has decided what becomes of the session, by the rule of "You: its plan needs a new go": jorch can then close
it as it is. The step Go does not change: it is the record of the go that started the run. A run that is over, or whose plan has a go, has neither.

**A go given in writing**, by a yes to an announcement or by the human naming the plan, is a gate with `source = 'free'`. In the place of
"Answer", its step, Go or Gates, has "Your words": `answer` in a quote whose first line is "You wrote:". `answer` is what jorch has checked
against what the human typed; `entry`, the whole message, may speak of something else, and neither the server nor the page gives it. When the
question of such a gate is empty, the question says "none: no question was shown": the human named the plan, or recorded a decision with
`jorch decide`, which writes an `arbitration` of this `source` with an empty question. A gate with `source = 'question'` does not change.

**What jorch 0.3.0 adds to the evidence.** A key that is not there changes nothing. Any other key or value is another shape.

- `review` may hold `critical`, `major` and `minor`, the numbers of findings, whole numbers from 0, all three or none. The page says
  "Findings: 0 critical, 1 major, 4 minor".
- `review` may hold `gate`, `"G<id>"`: the yes by which the findings are delivered. Once the merge has landed, the page says "Delivered
  with its findings by your yes: G<id>". Before, it says neither delivered nor merged: "Your yes to its findings, when this merge was
  prepared: G<id>". The number is a link when the page has the gate.
- `tests` may hold `"suite": true`: "Whole suite: green on the merge".
- The evidence may hold `"untried": true`: the human had not tried the work. Once landed: "You had not tried the work when it was
  merged." Before: "When this merge was prepared, you had not tried the work." jorch may take it back when the merge lands. It is not
  said where "You agreed to its merge without trying it" is, as in "The acceptance".

**Work of others taken out.** The evidence of a merge, of a plan as of another session, has one more key when the merge removes or rewrites a line that others
have landed since the session began: `"undone": ["<file>", ...]`, or `["unknown"]` when jorch could not compare. It is written by the versions of jorch after
0.1.0, on schema 5 as on schema 6, while the merge is prepared and once it has landed; most refusals put their code and reason in its place. The page of the run shows it as "Work of others taken out", with each text of the list,
`unknown` as it is, between the review and the tests. Without the key, nothing changes. An empty list is another shape. In the report, the same fact is one of
the `anomalies`, a text as the others.

Times are in milliseconds. Go and gates: `decided_at`. Launch: `at` of the `event` `launch` whose `object` is the address. Task: `ended_at`,
else `started_at`. Integration: `at` of each row, when it was asked. Report: `at` of each row. Closure: as in "Sessions". A step whose time is
missing has none. A step with a time also shows how long after the previous one that has a time.

## Plans

One row for each `plan`: name, path, repository, state, revision (its first 7 characters; the page of the run has it whole), starts used of those allowed (`attempts`, `ceiling`), last run with its session,
state (the one shown) and verdict. A plan that is `running` and whose last run is live and in Stuck has, after the pill of its state, the pill of the cause, the
same sign and word as in Stuck. Live runs first, by name, then the queue in its order, then the others by name. Two repositories may
each have a plan of the same name and path: a plan is known by its repository and its name. A plan has a row
once its go was asked, so the page says: "Only the plans for which a go was asked at least once are listed." The notes of a plan say
"Notes: the last 5 of 7" when it has more than those shown, else their number alone, as "Notes" says.

**Finished plans** are those that are `done` or `abandoned` and have no live run; the live runs are those that hold a slot. They are in one `details` under
the others, folded, in the order above, whose summary says how many there are: "Finished: 12". There is none when there is no finished plan. When all are
finished, the page says "No plan is open." above it, or "Unknown now: no plan was open at the last read." when it is not `Live`. What the reader has opened
stays at each message, the notes of a plan too. When the plan that has the focus goes to the folded list, the focus goes to the summary of the list; when
the list is open, to the same link of the same plan.

**A link to a row**, from Sessions or from the page of a run, has the row in the anchor of its address. Once the rows are there, the list of the
finished plans is opened if the row is in it, the row is brought under the line of the connection, and the anchor leaves the address: Back to Plans
does not lead to the row again, but to the place of the reader. That place is not found when it was at a row of the finished plans, their list being folded
again, or when a filter was typed, the filter being empty again.

**The filter** shows the plans for which each word is in the name, the path or the repository, whatever the case and the accents, by the rule of the one of
Ideas. The page then says how many plans it shows, and the summary "Finished: 2 of 12"; no other number changes. It stays at each message, with the focus.
"No plan matches the filter." when there is none.

## What every live page says

One line gives the state of the connection: its sign, its word, the time of the last read, and what the reader has to do. `Live` asks for nothing, so it
has no sentence. `Connecting` has none either for a reader who comes back to the live pages once a read is known: on a narrow screen the sentence
would add a row for a moment, and Back would find the place a row away. Under `No registry`, it first says which folder was read, "Folder read: /made/up/state/jorch.", and in no other state. The line stays in view under the bar when the page scrolls, at every width. What gets the focus, or is reached by an anchor, stops under
it, whatever its height at that moment. When the line grows afterwards, as it does when the server stops, it may cover a row or two of what was there, until the
reader scrolls: the page does not move by itself.

The number of entries that wait is in the menu of every live page, and in the title of the tab of Sessions, only while the page is `Live`, as "The banner of
Sessions" says.

**Registry busy.** Another program may keep the registry locked, as a database browser left open can. An ordinary write of jorch is far shorter than a read
may wait. The line says it once the last whole read is 15 seconds old at a new try, so within about 20 seconds, or at once when there was none. What was read before
stays on the page, and what was empty is "unknown". The line says to close the other program, such as a database browser. The next whole read makes the page `Live` again.

**Times and durations.** Times come from the machine of jorch, and the clock of the browser may differ, as that of a tablet after a sleep. Each
message has the time of the server when it is written. The page keeps the difference with its own clock at the receipt, and counts every
duration with it, also between two messages and once the server has stopped; so is the choice to write the date before a time, the day being that
of the time zone of the browser. A page that is out of date takes it too. A message without it, from a server of before, changes nothing. The
delays of the feed, 15 and 2 seconds, stay on the clock of the browser.

A duration is in minutes, then in hours and minutes, "2 h 5 min". From 24 hours it is in days and hours, "3 days 4 h", with "1 day" in the
singular and no "0 h"; from 7 days, in days only. A time has no seconds, "08:00", but for that of the last read and for those of the events of the
page of a run.

**Page out of date.** The site may be built again, or the console updated, while a page is open: this page may not know what the server says now. So each
message has the name of the built site: that of the script `main-<hash>.js` which `dist/browser/index.html` loads, read again for each message, since the
site may be built under a server that runs. The hash changes with any script of the site, those loaded on demand included. A page that was made with another script does not take the message: it keeps what it showed, says
"Page out of date" and "Reload this page", and is no longer `Live`. It stays so until a message has the name of its own script again,
but for the time when the server does not answer: it then says Disconnected, as any page. When one of the two names is not known, nothing is said that was not said before: a
build takes `index.html` away for a moment. An update of the server without a build of the site is not
seen so: an entry of Waiting for you of a kind that the page does not know is then shown as "An entry that this page does not know", with `jorch status` to read.
A reader who leaves the live pages, for the concepts, and comes back to Sessions, Plans or Ideas once the site was built again, before or after leaving,
finds "Page out of date" and no "cannot be read now": on Sessions and Plans the lists are as they were, and Ideas reads its ideas again.

The time of the last read stays whatever comes after that read: another state of the registry, a server that stops, a server started again, a reader
who leaves the live pages and comes back. It is "unknown" only when neither the page nor the server knows of a read. In the same way, a list that is
not there "cannot be read now" after a read, and "has not been read" when none is known.
What Sessions and Plans showed stays too for a reader who leaves the live pages and comes back, also once the server has stopped, under
"Disconnected". So does the last run that a page of a run showed, for this reader who comes back to it: it is there at once, and Back from Plans or from
a concept page finds their place. Ideas has no list of its own in the feed: it says "cannot be read now" when its read then finds no server, or a busy registry.

An update does not take the focus from the reader: it stays on its link or button, also when the entry changes place.

**On Sessions**, when an update takes away what has the focus, a link, a button, a summary, or a title to which this rule or the banner gave it, the
focus goes to the first of these that is there:

1. the same link of the same entry; when the lost link led to a session, another link to this session;
2. the title of its entry, when the entry is still there without it;
3. the title of another entry of the same session, wherever it is now: in Stuck, Working, At rest or Relieved, else in Waiting for you, else in
   Recently closed. The session of an entry is the one that its title names: a request, whose title names none, is of no session, and "Restart the
   orchestrator" is of the last one;
4. the title of the group that the entry has left, or in which the button was, when it is in no entry, as that of `jorch gate withdraw G52`;
5. the title of the page, since the groups Relieved, Announced, Instructions in force and Requests go with their last entry.

It never goes to the link, the button or the title of another session, never makes the page scroll, and a reader who has left the place is not
brought back. The next Tab goes on from there.

On Plans, a link to a row of Plans or to a concept page has the same address in many entries: the focus never goes to that of another one, and when
the entry has this link no longer, it goes nowhere else. Plans, Ideas and Costs have their own rules, as their sections say.

A live page is loaded when it is asked for. When it cannot be, because the server has stopped or the site was built again, the page that the reader is
on stays, and says so where it is in view, with what to do. The concept pages are loaded in the same way: once the server has stopped, Concepts opens from a
page already open only when this tab has shown a concept page since its last load. "Page not found" loads the text of the concept pages as
a concept page does, so a tab that has shown it counts as one that has shown a concept page.

A browser keeps six connections to the server, and each tab on a live page holds one. With six, none is free until one of these tabs is
closed or leaves the live pages. A click on a live page that its tab has not shown yet waits without a word, in one of the six too. So does a click on Concepts in a
tab that has shown no concept page since its last load: it leaves the live pages only once another tab has freed a connection. "Page not found"
loads this text too, and counts here as a concept page does. The page of a run
cannot read its run: it asks to close some tabs, unless it is `Disconnected`, which comes first. One more tab stays blank when it is opened by its
address; on a live page that it has already shown, it says `Disconnected` although the server runs. This limit is known and left as it is.

## What the server gives

`npm start` runs `server/server.mjs`, on `127.0.0.1` only, port `PORT` or 4174. It serves the built site and five reads, two of them in "Ideas" and one in "Costs". It accepts `GET` only,
a `Host` that is `127.0.0.1` or `localhost` with its own port, and an `Origin` that is absent or its own; under `/api/`, it also wants a
`Sec-Fetch-Site` that is absent, `same-origin` or `none`. All the rest is refused with 403 or 405. No answer may be shown in a frame, and none under
`/api/` is kept: see the next section.
Another account of the machine can read the console while it runs: this is a known limit of a server started on demand.

It goes on when nobody reads what it writes any more, as in `npm start 2>&1 | less` once `less` is quit. A SIGINT or a SIGTERM ends it at once, also
when the signal is sent to the process of `npm start` alone.

Once it listens, it prints its address, that of Sessions, and the folder of the registry that it reads, whether there is a registry in it or not:

```
console: http://127.0.0.1:4174/
console: Sessions: http://127.0.0.1:4174/sessions
console: reads the registry in /made/up/state/jorch
```

`GET /api/overview` is a stream of server-sent events. A `Message` is sent at the connection, at each change (checked every second), and every
5 seconds. It is whole, but with `?changes` it may leave its overview out, as "What is not sent again" says. A client without a message for 15
seconds is disconnected.

`GET /api/runs/<address>` answers a `RunDetail` with an `ETag`, or 304 without a body to a request that has this value in `If-None-Match`; 404 for
an address without a run, or 503 with `{ status }` when the read has another outcome than `ok`.

Times are in milliseconds. `null` means not known, or nothing.

```ts
type Status = 'live' | 'no-registry' | 'other-schema' | 'needs-recovery' | 'busy' | 'unreadable';
// `overview` is the last whole read, kept when the registry is busy, unreadable or needs recovery, and null with `no-registry` and `other-schema`.
// `readAt` is the last time that a whole read was known to be true: it is kept in every status, and null before the first one.
// A busy registry changes only the status `live`, which becomes `busy` once `readAt` is 15 seconds old, or null.
// `site`: the name of the script of the built site, null when there is none.
// `overview` is absent with `?changes` only: it is then that of the message before, on this connection.
// `folder`: that of the registry that the server reads, with `no-registry` only. The path of the file of a key is never in a message.
// `now`: the time of the server when the message is written. It alone never makes a message go out.
interface Message {
  site: string | null; status: Status; readAt: number | null; schema: { found: number | null; known: number[] } | null;
  folder?: string; now: number; overview?: Overview | null;
}
interface Overview { waiting: Wait[]; announced: Announced[]; stuck: Stuck[]; slots: Slots; quota: Quota; running: Running[]; queue: Queued[]; closed: Closed[];
  plans: PlanRow[]; closedTotal: number } // all the closed sessions, orchestrators excepted: `closed` has the last five

type Wait =
  | { kind: 'gate'; gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null }
  | { kind: 'orchestrator'; former: string | null; command: string }
  | { kind: 'setting'; file: string; problem: string } // `problem` is in the words of the console
  // `requires`: the prerequisites that are abandoned, with the cause `prerequisite` only. `since`: when the go was given.
  | { kind: 'plan'; repo: string; name: string; path: string; cause: 'changed' | 'prerequisite' | 'unreadable'; requires: string[]; since: number | null;
      problem: string | null } & Asking // `problem` as in `Queued`
  | { kind: 'no-go'; address: string; name: string; plan: string; repo: string } & Asking // a stuck session with `next: 'go'`
  // The plans that the ceiling of the day holds for the human; `tell` null: once the orchestrator is back.
  | { kind: 'ceiling'; plans: string[]; tell: { address: string; name: string } | null; since: null };
// How to have a new go asked: `tell` this orchestrator, or start one on `repo` with `command`. Both null: once the orchestrator is back.
// `announced`: `G<id>`, the new go of the plan, which `Overview.announced` has.
interface Asking { tell: { address: string; name: string } | null; command: string | null; announced?: string }
// A go or a closure of the orchestrator that no question shows. `options` is null. `repo` as in a `gate` of `Wait`.
type Announced = { gate: string; type: string; question: string; plan: string | null; address: string; name: string; since: number | null;
  repo?: string } & Question;
interface Slots { total: number | null; holders: { address: string; plan: string }[] }
interface Quota {
  problem: string | null; // why `usage.json` cannot be used
  read: number | null; // when the reading was made; null: none yet
  week: { used: number; resets: number; today: number | null } | null; // `today`: points; null: unknown
  reset: number | null; // when the week was reset, nothing of it read since; `week` is then null
  stale: boolean;
  five: { used: number; resets: number; past: boolean } | null; // `past`: reset since
  ceiling: { off: 'key' | 'none' | null; wrong: string | null; share: number | null; // `share` null: unknown, or none
    set: string | null; passed: boolean; yes: string | null; no: string | null }; // the gates that count, `G<id>`
}
interface Queued {
  repo: string; name: string; path: string; since: number | null; // when the go was given
  wait: 'changed' | 'prerequisite' | 'setting' | 'no-slot' | 'over-quota' | 'unreadable' | null; // null: it can start
  problem: string | null; // what stops the read, with `unreadable`, or that the file is gone, with `changed`: in the words of the console
  requires: { name: string; state: string | null }[]; // the prerequisites not done; null: no go was ever asked for it
  next: 'nobody' | 'orchestrator' | 'restart' | 'human' | 'tomorrow'; // `restart` and `human` are for the human; with `no-slot`, who frees a slot
  declined?: string; // with `tomorrow`: `G<id>`, by which the human said to wait
  told: number | null; // when the last `slot-free` was written, if it names the plan
}
interface Stuck {
  address: string; name: string;
  cause: 'failed-start' | 'interrupted' | 'decision' | 'failed-twice' | 'blocked' | 'question';
  run: boolean; // whether the session has a run, and so a page, as in `Closed`
  text: string | null; // the answer to apply, or the open points of the report
  gateOpen: boolean; next: 'orchestrator' | 'restart' | 'go' | 'session'; // `restart` and `go` are for the human
  gateAnswered?: true; // with the cause `interrupted`: no question is open, and one has an answer that jorch has not counted
  over?: true; // the run of `plan` is over: the session was opened again since
}
interface Running {
  address: string; name: string; type: string; state: string; interactive: boolean;
  turn: boolean | null; turnSince: number | null; background: number | null; inbox: number | null;
  plan: string | null; task: { state: string; failures: number } | null; integration: string | null;
  report: { version: number; verdict: string; stale: boolean } | null; last: { act: string; at: number } | null;
  noGo?: true; // its run is live and its plan is `no go`
  over?: true; // the run of `plan` is over: `task`, `integration` and `report` are then null
}
interface Closed {
  address: string; name: string; run: boolean; verdict: string | null; openPoints: boolean;
  range: { from: string; to: string } | null; duration: number | null;
  at: number | null; // when it was closed
  how?: 'never-started' | 'abandoned'; // absent: an ordinary closure
}
interface PlanRow {
  repo: string; name: string; path: string; state: string; revision: string | null; starts: number; ceiling: number;
  run: { address: string; name: string; state: string; verdict: string | null;
    cause?: Stuck['cause'] } | null; // why it is stuck: a live run of a plan that is `running`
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
  noGo?: { decided: boolean }; // a live run whose plan is `no go`; `decided`: what becomes of its session, and jorch can act on it
}
interface GateRow { gate: string; type: string; state: string; question: string; answer: string | null; note: string | null; at: number | null }
```

`results`, `evidence`, `fields` and `anomalies` are the texts of the registry, unread: the page reads them, and shows them as they are when it cannot.

## What the server refuses, and what nobody keeps

Where this section says something else than a section above, it wins.

- **In no frame.** Every answer has `X-Frame-Options: DENY`, the feed, the refusals and the files of the site included. Without it, six frames in another page of the same
  browser, a file opened from the disk included, take the six connections, and the console does not open until that page is closed; such a page can also show the console.
  The view of an editor that shows a site in a frame cannot show the console either.
- **No answer under `/api/` to another page.** A request there whose `Sec-Fetch-Site` is present and is neither `same-origin` nor `none` is refused with 403 and "forbidden", whatever it asks for. Without it, a `<link
  rel="prefetch">` in another page tells a run that exists, 200, from one that does not, 404. A client without this header, such as `curl` or an old browser, is answered as before. The pages themselves can still be
  reached by a link from anywhere.
- **Kept by nobody.** Every answer under `/api/` has `Cache-Control: no-store`, whatever its status: the browser writes no text of the registry or of an idea on the disk.
- **The port of a tunnel.** A `Host` that is `127.0.0.1` or `localhost`, with another port or without one, is refused with 403 as before, but with these words, where 4174 stands
  for the port of the server: "forbidden: the console answers on its own port only, 4174. Through a tunnel, use 4174 on your side too, then open http://localhost:4174/sessions".
  Any other `Host`, and a foreign `Origin`, get "forbidden" and nothing more. What the request holds is never repeated.
- **The address of a session** is `S` and digits, for the page as for the server, and nothing more: a parameter after `;`, as in `/sessions/S2;address=...`, takes the place of the address in the router. Any other
  text there is "Page not found", in the page and in the title of the tab: a link must not write there what it wants.

## What is not sent again

Where this section says something else than another section, it wins.

An open page has a message every 5 seconds, which tells that the server and the registry are there. What the page already has is not in it.

**The feed.** The page asks for `/api/overview?changes`. On such a connection, a message leaves `overview` out when it is, to the letter, that of the last message written to this same connection. `null` is a value
as any other: it means that there is no overview, never "as before". The first message of a connection always has it. A connection that was passed over, because it had not taken the message before, is compared
with what was last written to it, not with what the others got. All the rest of the message is always there. Without `?changes`, each message is whole, as before: a page left open since a former version, which
may not know that the site has changed, goes on as it did.

The page puts the overview of the message before in the place of the one left out, **before** it looks at the name of the site: a page that is out of date takes no message, but still
has to know the last overview, or it would show an older one once it is up to date again.

**A run, the ideas and the costs.** `GET /api/runs/<address>`, `GET /api/ideas` and `GET /api/costs` give, with 200, an `ETag` made from the body. A request with this value in `If-None-Match` gets 304
and no body when the answer would be the same. The read is done each time: a death, or what git says, changes no file of the registry. The page keeps the value of the answer that it
shows, and sends it itself, since `no-store` leaves the browser nothing to compare with.

- On the page of a run, the value is held with the run that is shown, which is kept when the reader leaves the page, and lives as long as it: it is sent only for the address of this run, it stays through a 503 and a read that was given up, and it goes when the page
  holds another run, or none, as after a 404, a run that has moved, or a failed read of another address.
- A 304 is a good read: on both pages, what says that the read failed or had no answer goes away. On the page of a run, it stands for the run whose value was sent: the page keeps that run with the request, and shows
  it as if it had come with a 200, whatever it holds by then. So a reader who goes to another run and comes back at once finds the first one. It obeys the order of the answers as any other one: after the answer to a
  later read, it is dropped.

```ts
interface Message { overview?: Overview | null } // absent, with `?changes` only: that of the message before, on this connection
```

Left aside: to send only what has changed in an overview, and to compress. A registry at work changes less often than every 5 seconds, and the overview of a busy one is some 20 kB.

## The cards of Sessions

Where this section says something else than another section, it wins.

A session that does nothing must not look like one that works, a question comes with its answers and the way to answer it, and what a session wrote must not pass for the words of the console.

### Working, and At rest

The sessions that are neither closed nor stuck are in two groups: **Working**, then **At rest**, each with its count. A session is in only one of Stuck, Working and At rest; an orchestrator that is
gone, and one that was relieved, stay where the sections above put them, in none of the three. The line of the slots, and that of the closure
agreed ahead, are under the title of Working. An empty group says "No session is working." or "No session is at rest.".

**A session works** when it is `active` or `reported`, with no observed state, and its turn runs or its `background` list is not empty. A turn runs when `turn` is 1, the `process` of the session is alive, and either `turn_at`, the last sign of life of the session, is less than 2 hours old, or `dialog` is not NULL,
as `turnRuns` in `src/hold.mjs` of jorch: the end of a turn can be lost, and jorch no longer believes it then, but a turn that waits for the human gives no sign for as long as they do not answer. A dead harness records no end of turn: At rest may hold a dead session, one that is handing its job over, an incoming one that is interrupted or one that jorch is closing, and its card does not say "in progress", even with a `dialog` left set. All the others of these two groups are in At rest, those that wait for an answer, start or end a handover included: it holds what is not known to work.

**The state shown.** An `active` session that has no observed state and does not work is not shown "active". The first line that is true counts; any other session keeps its state, `reported` included:

| Shown | When |
| --- | --- |
| `~` Silent | `turn` is 1, but its last sign of life is 2 hours old or more, or not known |
| `‖` At rest | `turn` is 0 and `background` is an empty list |
| `?` Unknown | `turn` or `background` is not known |

It is so in the two groups, for the last run of a plan on Plans, and in the header of the page of a run, which adds "(active in the registry)" whenever the state shown is not the stored one. The clock decides, at each read: a session becomes silent without a change in the registry.

**Its card** also says its last sign of life, `turn_at`, before its turn. When `turn` is 1 and the turn does not run by the rule above, whatever the state shown, the card says "Turn: its end was not seen", and not "in progress". A line that has nothing to say is left out: no background task, no failure, no integration, no report. What is not known stays, as "unknown".

### A question, and its answers

The entry of a gate in Waiting for you has for title who asks, "S8 EXPORT asks you", with the type of the gate in its pill. Then the question; its answers, numbered in the order of `gate.options`, each with its description; and "Answer in its window:",
with `jorch show S8`, a command apart. `G<id>`, the plan, the time and the rest stay under it. `gate.options` is a JSON list of `[label, act, description]`, the recommended one first, which its label says. The act is not shown. Of a text of another shape, no answer is shown, and
the rest stays.

The page of a run shows the same for a gate of the session that has the run, while it waits: `asked`, with `asks` above 0 and `tool_use` NULL, and the session observed `waiting`. Any other gate has neither the answers nor the command.

### What a session wrote

It is in a quote: a thin rule at its left, along all its lines, and a first line that says who wrote it, inside the rule. The console adds nothing inside but this line. A text that is empty or not known has no quote: "none" or "unknown", as before. What the console says of a text that it has cut, how many characters are left out and
that `jorch export` gives them, comes under the quote. In a quote:

| Text | Its first line |
| --- | --- |
| a question and its answers, unless jorch alone has worded them | "As S8 asks it:" |
| the open points of a report, in Stuck | "S16 wrote, as its open points:" |
| the text of a request, in Waiting for you and in "Requests between sessions" | "As S7 SEARCH (plan search-by-author) asks it:", or "As the orchestrator asks it:". Not "wrote": after a handover, the request is that of the next session |
| what a request is about, in "Requests between sessions", which may be any text | "About, as S7 SEARCH (plan search-by-author) says it:", in the same way, in a quote of its own |
| the text of an announced go, when it is the go of a need | "As S1 asks it:" |
| the words of a go given in writing, on the page of a run | "You wrote:" |

jorch alone words three questions, which have no quote: the go of a plan, any closure, and the arbitration of a second failure, whose `subject` is empty. In all the others a session has a say: the go of a need holds the text of this need, an instruction
the restriction, an acceptance the text of its agent. The page of a run follows the same rule for each of its gates. The announcement of a new question, which has no rule to see, says "as S8 asks it" too, for a question that is in a quote only.

### What must be seen first

Each entry of Waiting for you and of Stuck has a thick left edge, in the colour of the text, and no other entry of the page has one, an announced go included: with some forms of colour blindness, the tones of "active" and "Interrupted" are nearly the same.

An entry of Stuck also says its plan, by the name that "Several repositories" gives, "none" without a run, and its last sign of life.

### What the server gives for it

```ts
interface Question { options: { label: string; text: string }[] | null; byJorch: boolean } // null: it does not wait for an answer
type Wait = { kind: 'gate' } & Question; // its `options` is never null: an empty list when they cannot be read
interface GateRow extends Question { free?: true } // given in writing: `answer` has the words of the human
interface Running { works: boolean; silent: boolean; sign: number | null } // `state` is the one shown; `silent`: `turn` is 1 and does not run; `sign`: the last sign of life
interface Stuck { plan: string | null; sign: number | null }
interface RunDetail { shown: string } // the state shown, beside `stored` and `observed`
```

`state` in `Running` and in the `run` of a `PlanRow`, and `shown`, have three more values: `at-rest`, `silent` and `turn-unknown`, which the server knows as words of its own. Their signs are in `LIVE_MARKS`.

Left aside: an entry folded; a quote for the notes on Plans, which already say who wrote them, and for the report on
the page of its run, which is all the words of that session.

## The banner of Sessions

Where this section says something else than another section, it wins.

On a loaded day Sessions is several screens long. Five numbers stay in view while the page scrolls, and the number of entries that wait is in the menu of every live page.

**The five numbers.** Between the title of the page and the line of the connection, five buttons, always in this order, each with a sign, a number and a word:

| Button | Goes to |
| --- | --- |
| `◆` for you | Waiting for you |
| `!!` stuck | Stuck |
| `▶` working | Working |
| `‖` at rest | At rest |
| `≡` queued | Queue |

- The number is the one in the title of the group, by the same rule, so the two never differ: "unknown" there is `?` here, read as "unknown" by a screen reader. When the page is no longer `Live`, a number stays as the title keeps it, and the line under it says so.
- A number that is 0 or unknown has the tone of `‖`, and the sign and the word stay: nothing calls for the reader there.
- A button leads to the title of its group, which stops under the banner and the line, or as near as the end of the page lets it. The focus goes to this title, so that the next Tab goes to the first link after it: one of the group, when the group has any. Queue has none. A second click leads there again.
- They are buttons, and no links: the address gets no anchor. With one, Back from the page of a run would lead to the title, and not to the place where the reader was; and a reload would stop short of the title, since the lists are filled after it.
- Recently closed, and the groups that are there only when they have something, have no place in the banner.

**Its place.** It stays in view under the bar, with the line of the connection under it. From 768 px wide, the sign, the number and the word are on one line: 139 px stay in view, the bar and the line of the connection included. Under 768 px, the word is under the number: 147 px at 360 px wide. These are
the heights of the usual font size, with the line of the connection on one row. Under 340 px wide, the buttons take two rows, or more when the window is narrower still or the font much larger. A word is never cut, nor on two rows, also with a larger font of the browser: these two widths, 768 and 340 px at
the usual font size, are 48rem and 21.25rem, and follow it. In a window less than 30rem high, such as a phone on its side, there is no banner: the line of the connection stays, and each title keeps its number.

**Beside the titles.** What would not fit in the banner is beside the title of the group, or under it when there is no room. It is there only when it is known:

| Group | What it says |
| --- | --- |
| Waiting for you | "Oldest question: 41 min ago.", for the gates only: the other entries do not all say since when they wait |
| Stuck, At rest | "Oldest sign of life: 1 h 27 min ago.", among the entries whose sign is known |
| Queue | "Waits for you: 2.", the number of its entries with the sign `◆` |

Working has the line of the slots already.

**The number in the menu.** "Sessions (5)", on every live page: the number of entries of Waiting for you, the one in the title of the tab of Sessions. Neither has one when it is 0, or when the page is not `Live`. The other pages read nothing from the server, so their menu has no number. The title of the tab of the
other live pages does not change.

## Within reach on a tablet

Where this section says something else than another section, it wins.

**A command that the reader is to run**, on Sessions, on the page of a run and on Ideas, is in a block of its own, with a button "Copy" beside it,
44 px high. It copies the command and nothing else, to the letter, also one with a place to fill, such as `<mode>` or `<the same key file>`. The button
then says "Copied" for 3 seconds, and a screen reader is told. When the browser refuses, has no clipboard, as outside `https`, `127.0.0.1` and
`localhost`, or has not answered after 3 seconds, the page says under the block "Not copied: select the command", and selects it; an answer that comes
later is still told. A tap on the command selects it, as before. An update takes from the button neither the focus nor its word; a command that changes
has not been copied, and the word goes. For a screen reader, the name of the button is the word that it shows, then its command, as
`Copy jorch show S4`, and `Copied jorch show S4` while it says so: only buttons that copy the same command have the same name.

A command that a sentence only names, as `jorch status` or `jorch export`, stays in its sentence, without a button. So do those in the words that the
server gives in `act`, for what a repository lacks, and `npm start`, which the line of the connection names in its sentence when it is `Disconnected`,
and the alert of the top bar when a page cannot be loaded.

**Links to touch.** On Sessions and Plans, each link to a session is at least 44 px high to touch. Its entry is no higher for it, the place to touch
going over what is around the text. So are, on Sessions, the name of a plan and the type of a gate, and the name of a plan in the header of the page
of a run. None of these is over another place to touch: the type of a gate, and the plan of a stuck session and of the header of a run, have it going
down more than up, away from a link or a button above. The entry of a gate or of a stuck session is at most 12 px higher for it.

**The question that waits, on the page of a run.** While a gate of the run waits for its answer, as "A question, and its answers" says, the header of
the page has, right under the line of the connection and above its panel, "Waits for your answer: G7", with each of the gates that wait, in the order
of the page. Each one leads to its step, and its link is 44 px high to touch. Without one, there is no line. When the page says that the run is from an
earlier read, the line comes after that, as the rest of that read.

**Words explained.** In Waiting for you, the type of a gate leads to the concept page of the gates. In Working, At rest and Stuck, and in the header of
the page of a run, the name of the plan leads to its row on Plans, as "Plans" says. With schema 6, the name that the pages show, `web:pruning`, tells two
plans of one name apart. Before, the row is the one whose last run is this session, else the only one of this name; else the name is no link. Back from
there finds the place of the reader.

## Signs

The states of a session, a plan, a task, a gate and an integration have theirs in `MARKS`. The live views add a second export, `LIVE_MARKS`, in the
same file, since a test refuses in `MARKS` what is not a state of a concept page.

| Sign and word | For |
| --- | --- |
| `●` Live, `✕` Disconnected, `↻` Needs recovery, `○` No registry, `≠` Other schema, `▲` Unreadable registry, `⊠` Registry busy, `«` Page out of date | the connection |
| `‖` At rest, `~` Silent, `?` Unknown | the state shown for an `active` session that does not work, as "The cards of Sessions" says |
| `◆` for you, `!!` stuck, `▶` working, `‖` at rest, `≡` queued | the five numbers of "The banner of Sessions" |
| `◇` announced | a go or a closure only announced, under Waiting for you; its tone is `idle` |
| `!` Start failed, `!!` Failed twice, `⇢` Decision to apply | the causes of a stuck session, beside `■` Interrupted of `MARKS` |
| `◆` Waits for you, `…` Waits for a plan, `≡` No free slot, `◷` Waits for tomorrow, `↑` Can start | a plan of the queue: the first when `next` is `human` and it does not wait for a slot, else its wait. One that can start is `↑` also when the orchestrator is gone |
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

The console reads nine schemas: 2, 3, that of this section, 4, that of "Who pays" below, 5, that of "The handover", 6, that of several repositories
under one orchestrator, 7, that which keeps the cost of a session, 8, that which keeps whether Claude in Chrome is asked for, 9, that which keeps
what writes a task, and 10, that which keeps the trials. So jorch can be installed before or after the console is changed, and be upgraded
while the console runs. Each one only adds to the one before. Schema 3: the tables `request`, `note`, `note_plan`, `instruction` and `acknowledgement`, the column `session.noted`, and the type
`instruction` of a gate. Schema 4: the column `session.key_file`. Schema 5: the table `handover`. Schema 6: the columns `repo.label`, `repo.root`,
`gate.repo`, `gate.tier`, `gate.effort`, `session.tier` and `session.effort`. Schema 7: the column `session.cost`, what a closed session has cost,
which only `GET /api/costs` gives, as "Costs" says. Schema 8: the columns `gate.chrome` and `session.chrome`, whether Claude in Chrome is asked for,
which stay on the server; the question of a go that asks for it says so in its own words, which the page shows as those of any question. Schema 9: the
columns `gate.writer`, the model with which OpenCode writes, which a go names, and `task.writer`, what jorch keeps of its calls for the task, the text
given to it included: both stay on the server, and the question of such a go names the model in its own words. Schema 10: the table `trial` and the
column `gate.trial`, which stay on the server. The observed states that the console works out are the same in all nine: see the gap in "Observed
states".

- Each schema has its lock: `content/registry.lock.json` for the last one, which `sync-registry.mjs` writes and `concepts-drift.mjs` compares, and
  `content/registry-<number>.lock.json` for the former ones, 2 to 9, which no script writes again. The number in `meta.schema` says which lock a
  registry is held against: all the tables and the columns of this one must be there.
- `other-schema` is a number without a lock, or a table or a column that is missing. It comes with the number found, or null, and all the numbers
  known: `schema: { found: number | null; known: number[] } | null` in a `Message`.
- A table or a column that a schema has added is asked only of a registry whose number is this one or more.
- jorch upgrades the file in place, in one transaction, at the first command of the new version made while no run is live: with a live run, the new
  version refuses its commands (`live-run`) and leaves the schema as it is. The connection of the console stays open, and the next read sees the last
  schema. No page is empty in between.
- A former schema is given up, with its lock, by a later plan: when no registry that somebody still reads has it.

**What schema 6 changes on a page** is in "Several repositories" and "The level asked for" below.

### Instructions in force

An instruction is in force when its `state` is `active` and its `ends` is NULL or still to come: jorch writes `expired` at its next look only, so the
clock decides, at each read.

**Its scope.** `targets` is a JSON list. `all`: every session, the orchestrator included. `repo`: the sessions whose repository is in the list. `plans`:
the sessions with a live run of a plan whose `id` is in the list. A list that cannot be read covers nothing, and is shown as it is.

**The group** "Instructions in force" comes after At rest and before "Requests between sessions", by `id`. Each entry says:

- `I<id>`, the words of the human, on several lines when they have several, and since when: `at`;
- to whom it applies: "every session, the orchestrator included", "every session of <repository>", or the plans, each with its repository;
- what it blocks, as below, and until when: its `ends`, or "until you lift it: say so in any session of jorch";
- its sessions, folded in one `details` whose summary says how many of those that have to have acknowledged, "3 of 13 acknowledged", or "nothing to
  acknowledge" when none has to; what the reader has opened stays. Unfolded, each session of its scope that is not closed, with one of these: acknowledged, and when, if its row of `acknowledgement` has an `acknowledged_at`
  (jorch also writes a row with `refused_at` alone, for a session that it refused: this is no acknowledgement); "nothing to acknowledge", when its
  last report with `stale = 0` is `done`; "not acknowledged yet", which also stops its new work. Without any session: "No open session is in its
  scope.", and no `details`.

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

**The group** "Requests between sessions" comes between "Instructions in force" and Queue, by `id`: the oldest come first, and so do those that are overdue. Each entry
says `Q<id>`, its type (`question` or `act`), its text, what it is about when `object` is there, who asks, who must answer, since when (`at`), and its
`deadline`. From that instant on, the request is overdue, by the clock, and stays open. A session is said with its name and the plan of its last run. An `act` outlives
the session that asked it: a sender that is closed is said to be. When the one who must answer is the orchestrator and it is gone: "you: restart the
orchestrator".

**In Waiting for you**, after the plans of the queue and before the sessions that have not acknowledged: one entry for each `notice` with `kind =
'request-overdue'`, `recipient = 'H'` and `handled = 0` whose `object` is an open request, when the orchestrator lives. Several entries come by the
`id` of their request. jorch writes it once, when a request to the orchestrator is overdue. The entry says to tell the orchestrator, in its window, to
answer `Q<id>`, and that `jorch ack <n>`, in a terminal, takes the entry away once this is done. A request that is overdue for another session is told
to the orchestrator, and is not here.

The addresses are no links in this group nor in that of the instructions: the entry of each session, in Working, At rest or Stuck, has it.

### Notes

A row of `/plans` has the notes of its plan, by `note_plan`, folded in one `details` whose summary says how many they are, "Notes: 2", and "Notes: the last 5 of 7" when there are more than those shown. Unfolded, it has the last five, the
latest first: who wrote it ("you" for `H`, else the session with its name), when, and its text. A note wakes nobody and waits for nobody: it is nowhere
else.

A note or a request has no greatest length, and an overview has their texts: the server cuts each of these after 4,000 characters, and the page says how many
are left out and that `jorch export` gives them.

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

The requests answered, withdrawn or lapsed, which `jorch request --list` gives; which session has read which note; the request that another one
follows; the acts that an instruction has refused; a session or an orchestrator that is late for another reason than an instruction.

## Who pays

Where this section says something else than a section above, it wins.

With schema 4, `jorch start --api-key-file <path>` makes an API key pay for the orchestrator and for every session started after it. `session.key_file`
holds the path of the file of this key, never the key, and stays the same for the whole life of the session. NULL, or an empty text: Claude Code pays,
as it is set up. jorch cannot tell there a subscription from a key, and neither can the console.

**The words** are "API key" and "Claude Code account", always written whole, without a sign or a colour. "Paid by" is on each session of Working, of At rest and of
Stuck, and in the header of a run. With schemas 2 and 3, where there was no choice, it is always "Claude Code account".

**The path never leaves the server**: it is in no answer, no message of the feed, no error and no line of its log. The console does not read the text of
a notice, where jorch writes this path too. One limit: what a session or the human has written, such as a report, a note or a question, is shown as it
was written, and would show the path if they had quoted it.

**The command that starts an orchestrator**, in "Restart the orchestrator" and in the entry of a plan or of a run that needs a new go, has
`--api-key-file <the same key file>` before `--replace` when a key pays for the new sessions. It is a place to fill, and the entry says so: the path is
in what `jorch export` prints, as the `key_file` of the orchestrator that the entry names. Without this option, the new orchestrator would change the
payer, and jorch would say so only once it is started.

A new session is paid as the last orchestrator is, of any repository, as `PAYER` in `src/launch.mjs` of jorch: one that is closed without a
`harness_id` never started, and does not count unless there was no other. Nor does one that is observed `failed-start`, which jorch clears before
it makes another start. The command that `jorch status` gives takes the payer of the last one in all cases, so it differs there.

```ts
type Payer = 'key' | 'claude'; // the words of `jorch status --json`
type Wait = // three kinds have one more field: the address of the orchestrator whose key pays for the new sessions; null: no key does
  | { kind: 'orchestrator'; keyed: string | null }
  | { kind: 'plan' | 'no-go'; keyed: string | null }; // null without a `command` too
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

**An open handover** is said on the entry that each of the two sessions has in Working, At rest or Stuck, and on the page of the run: "Handover in progress:
S3 is to relieve S2, which keeps its job until then." It goes on as long as `lost` in `src/handover.mjs` of jorch says so: the outgoing session is
`active`, in the same attempt; the incoming one is not closed, `interrupted` or `failed-start`; the deadline has not passed; and the human has not
decided on a failure of the run, whether or not the stop of that session has begun. Two reasons of `lost` are left
aside, both for an outgoing session that lives: a go withdrawn before its stop has begun, and a plan that is done. When it does not go on, the page
says that jorch gives it up by itself, at its next look.

- An outgoing session that is dead is not Interrupted while its handover goes on: jorch refuses to resume it. It is at rest, `◐` Handover in
  progress, and an orchestrator is then not gone.
- An incoming session is never Stuck, and never an orchestrator that is gone: nobody resumes it. It is in Working or At rest until jorch closes it. It has no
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

## Ideas

Where this section says something else than a section above, it wins.

An idea is a file of the trunk that `jorch idea` writes. What follows gives the same list as `jorch idea --list --all`. The registry holds none, so
this page reads git, and changes nothing: to capture an idea or to set one aside is a command that the reader copies.

### What an idea is

- **Where.** For each row of the table `repo` (`path`, `trunk`), the files of the folder `docs/ideas` of the branch `trunk` whose name ends in `.md`,
  those of the folders below included, as the branch has them, never as a checkout has them. The name of an idea is the path of its file from this
  folder, without `.md`.
- **Its form.** The file starts with these four lines. They are read there and nowhere else: a text may hold `state: abandoned`. A fifth line, `---`,
  ends them, and the text follows.

  ```
  ---
  title: <one line>
  source: <one word of lowercase letters>
  state: open | framed | abandoned
  ```

  jorch writes `human` or `session` as the source. As jorch does, the console takes any such word.

- **Another form.** A file that does not start so is an open idea all the same, under its name, and the page says that jorch did not write it so.
  Nothing is hidden. A file whose lines end in CRLF is of another form, unlike a plan: jorch refuses to set it aside.
- **Its day** is not in the file. It is the day when the file came to the trunk under this name, the last time that it did: that of the merge, for a file that
  came by a merge. Else it is unknown.
- **`framed`** comes with a later version of jorch. The console knows the word and works nothing out.

### The three reads of git

They are made when the page asks, apart from the overview: the server never waits for them, and what becomes of them changes nothing for the plans of
the same repository. The repositories are read side by side, and in each one `cat-file` and `log` too: with the limit below, an answer takes six
seconds at most, whatever the number of repositories. git gets the variables that "Slots and queue" says, and takes no path or name of a request.

- `git ls-tree -r -z refs/heads/<trunk> docs/ideas/`: the files, each with its revision. No folder gives nothing, without an error; no such branch, or no
  repository, is an error. It is the only read as long as its answer is that of the last time when the three reads succeeded.
- `git cat-file --batch`, with the revisions not read yet: the texts. A revision never changes: it is read once, and kept as long as an idea has it.
  It exits with 0 and says `missing` for a revision that is not there: this read has then failed.
- `git log --first-parent --diff-merges=first-parent --root --no-renames --no-show-signature --diff-filter=A --name-only -z --format=%ct
  refs/heads/<trunk> -- docs/ideas/`: the days, read along the line of the trunk. Without `--no-renames`, a file that was renamed has none.

A call is given up after 3 seconds. For one minute, `log` is then not called there again when it is the one given up, while the two others go on; when
it is one of the two others, git is not called for the ideas of this repository at all. A read that fails is made again at the next request, or once
this minute is over, also when nothing has changed in git.

- **When `ls-tree` or `cat-file` fails**, the ideas read before stay on the page, and the number of this repository is "unknown". The group says what is
  wrong: "git cannot be run (<code>)" and "git did not answer within 3 s in <repository>: it is not called there again for one minute", as for a plan;
  "git finds no branch <trunk> that it can read in <repository>" for `ls-tree`, which is true of a missing branch and of a missing repository; "git cannot
  read the ideas in <repository>" for `cat-file`.
- **When `log` alone fails**, the ideas and their number are those just read. The days read before stay, and the others are unknown. The group says "The
  days cannot be read:", then "git cannot be run (<code>)", "git did not answer within 3 s: it is asked for them again in one minute", or "git fails".

### The page

`/ideas` is a live page, "Ideas" in the bar, after "Plans". It asks for the ideas again at each message of the feed. The five views are whole in the
bar at every width from 360 px: under 640 px, the brand, which leads where the first one does, is not drawn.

- **At the top**: how many ideas are open, in all the repositories, then, with a filter, how many it shows, then the filter, a panel with its label and a
  place to touch of 44 px, as wide as the page on a phone. The row of the second number is kept empty without a filter: the filter does not move at the
  first letter. When some repositories cannot be read, the number is that of the
  others, and the page says how many it leaves out; it is "unknown" when there are some and none can be read. An idea is shown when each word of the
  filter is in its title, or in its name when it has no title: any part of it, whatever the case and the accents. The filter changes neither the numbers nor what is ticked.
- **One group for each repository**, by path. The path is written only when there are several, with the number of its open ideas.
- **The open ideas**, the oldest first, those without a day last, and in the order of `ls-tree` when they have the same time. Each one is a card that says its title, its day and "by you" when its source is `human`. Its name, that of the
  file, is on the card only when it is open, or when it has no title, or one of spaces alone: it then stands in the place of the title, and is not written a second time. A
  sign before the title shows by its shape whether the card is open or folded; a screen reader has `aria-expanded` instead. The place to touch is at least
  44 px high and goes to the right edge of the card, and the text of a title can be selected. With a title on one row, a folded card is at most 64 px
  high at 820 px and 84 px at 360 px. On a folded card, a touch below the title, on its day or at the foot of the card, goes to the title too. The cards of "Framed" and "Set aside" are made the same way. A click on the title opens the whole text of the idea, as text and on its lines, and another one folds it. The text is what follows the five lines of the form,
  or the whole file for another form or without a fifth line; "It has no text." when there is none. When it cannot be had, the page says "This text
  cannot be read now.", and asks for it again at each message as long as the idea is open on the page.
- **To set aside.** An open idea has a box to tick. As soon as one is ticked, the line to copy is at the bottom of the window, wherever the page is
  scrolled, with how many ideas it sets aside, those that the filter hides included, all in the order of the list: `jorch idea --drop <name>...`, to run
  in a terminal, with jorch 0.2.0 or later. With ideas ticked in several repositories, there is one line for each, with its short name. What is at the
  bottom takes at most 40 % of the height of the window and scrolls inside beyond that, also with the keyboard; it goes when nothing is ticked. It never
  hides what has the focus, nor the end of the page, which can be scrolled above it: when a tick, an update, the state of the connection or the size of
  the window would put under it what was in view with the focus, the page scrolls to keep it above. A box that the bottom of the window cuts, ticked with a click or Space, was in view. What the reader has scrolled away is left there. When an update takes the focus away or gives it to another place, the page does not go to a place that is off the screen. The first tick is announced to a screen reader, once: an update of
  the page is not, and a line that a message does not change is not written again, so that a selected line stays selected. A name is written as it is when it has only letters
  without accents, digits and `_@%+=:,./-`. Any other one is between single quotes, with `'\''` for a single quote in it, as for a repository in the
  command that starts an orchestrator: a name never makes two, and the shell runs nothing of it. A name that starts with a hyphen, which would be an
  option, or that itself ends in `.md`, which jorch could take for another idea, gives way to the whole path, `docs/ideas/<name>.md`. There is no box in
  three cases:
  - the file has another form: jorch refuses it, and with it the whole line;
  - its name holds a control character, which a terminal could take for a key, or a no-break space, which a copy of the page turns into a space,
    or it is not UTF-8: it is read with loss, and jorch refuses such a path;
  - the repository is not that of the last orchestrator, the one of the greatest `lease.id`. Typed by the human, `jorch idea` acts on that one
    alone: the line would be refused, or would set aside an idea of the same name there. The group says so, and names the repository on which it acts.

  An idea that loses its box, for one of these cases or because it is no longer open, is no longer ticked and leaves the line. It is not ticked again when
  the box comes back.
- **Framed, then set aside**: under the open ones, each in one `details`, folded, whose summary says how many there are. They have no box. Neither
  is there when it has no idea.
- **No idea in a group**: "No idea yet.", then `jorch idea "<title>"` when jorch acts on this repository. When the last read of the ideas has failed, and
  the one before had none: "Unknown now: nothing was here at the last read.", as on Plans.
- **No repository in the registry**, as before the first start of an orchestrator: the number is 0, and in the place of the groups the page says
  "No idea yet: jorch knows no repository. Start an orchestrator on one first, with this command.", then `jorch start <repository> --permission-mode <mode>`.

An update takes nothing from the reader: the filter stays, and so do the focus, the texts opened and a selected text as long as their idea is in the
same list, and the boxes ticked as long as they are there. When the place that has the focus goes, the focus goes to the title of its idea if that is
still in the same list, else to the summary of the folded list that has the idea now, else to the filter. Ideas that were never read are "unknown",
never "none", as every list of a live page. When the server gives no answer in time, with six tabs on live pages for example, the page says so and
asks to close some tabs, as the page of a run does.

### What the server gives

`GET /api/ideas` answers an `Ideas` with an `ETag`, or 304 without a body to a request that has this value in `If-None-Match`, as "What is not sent
again" says; 503 with `{ status }` when the read of the registry has another outcome than `ok`. A repository that git
cannot read is no error of the answer. `GET /api/ideas/<revision>` answers the text of an idea, as `text/plain`, when the last read has an idea of
this revision, and 404 otherwise: no other file of a repository can be asked for. Both are closed to another page, shown in no frame and kept by nobody, as
"What the server refuses, and what nobody keeps" says.

```ts
interface Ideas { repos: IdeaRepo[] }
interface IdeaRepo {
  path: string;
  acts: string | null; // the repository on which `jorch idea` acts: `path` itself or another one. Null without any lease, which jorch never leaves: no box
  problem: string | null; // what stops the read of the ideas, in the words of the console; `ideas` is then what was read before
  days: string | null; // what stops the read of the days alone; `ideas` is then up to date, and an `at` may be missing
  read: boolean; // false: no read has succeeded yet, so `ideas` is empty and says nothing
  ideas: Idea[]; // in the order of the page, whatever their state
}
interface Idea {
  name: string; revision: string; title: string | null; // null: a file of another form, whose state is `open`
  source: string | null; state: 'open' | 'framed' | 'abandoned'; at: number | null; // in milliseconds
}
```

Left aside: labels, an order chosen by hand, the text laid out from its Markdown, the plan that takes an idea up, the ideas of a branch that is not the trunk.

## Costs

Where this section says something else than a section above, it wins.

From schema 7, the registry keeps what each closed session has cost. This page shows it, at API prices: a session paid by an API key does cost
that, one of a subscription does not. It decides nothing and changes nothing.

### What the server gives

`GET /api/costs` answers a `Costs` with an `ETag`, or 304 without a body to a request that has this value in `If-None-Match`, as "What is not
sent again" says; 503 with `{ status }` when the read of the registry has another outcome than `ok`. It is refused, closed to another page,
shown in no frame and kept by nobody as any read, as "What the server refuses, and what nobody keeps" says. No other answer has an amount.

```ts
interface Costs { kept: boolean; sessions: ClosedCost[] } // `kept` false: before schema 7, `sessions` is then empty
interface ClosedCost {
  address: string; name: string; type: string; repo: string | null; // `repo`: the short name of the repository
  closedAt: number | null; // null: closed before the registry kept the time
  minutes: number | null; reopened: boolean;
  cost: { usd?: number | null; whole?: boolean; models?: Record<string, number>; read?: number; written?: number } | null;
  estimate?: { minutes: number; usd: number } | string | null; // of a run; absent when its text cannot be read
  page: boolean; // it has the page of a run
}
```

The facts are those of `jorch cost --json`, as `factsOf` and `sum` of `src/cost.mjs` of jorch work them out, but of every closed session,
and without what OpenCode has used to write code (`writer` there), which jorch reads in its events:

- **Which.** Every closed session that has a conversation, the last closed first, orchestrators included. A run that was handed over is one
  entry, at its last session, with the costs and the times of all its sessions.
- **`cost`**: null while jorch has not read it, which its next closure or `jorch cost` does; `{}` when it cannot be known. `usd` null: jorch
  has the tokens only. `whole` false: a part is missing. A text of the column that is no cost counts as `{}`.
- **`minutes`**: from its start to its last report `done`, or to its closure without one. Null when it was reopened, or a time is missing.
- **`page`**: a run that took its run over, which has a page. One that never did has none.

The tables are read once, in one transaction, and grouped in memory: with 1,000 closed sessions and 50,000 events, the read takes less than
100 ms.

### The read of git

The estimate of a run is that of the text that ran, `run.revision`, whatever the trunk says since: the line `- estimate:` of the fields of its
task. It is given as `{ minutes, usd }`, or as the text itself when it is no such figure, which the page does not show; null without the line.

`git cat-file --batch`, in the repository of the session, gets the revisions not read yet. It is made when the page asks, apart from the
overview: nothing else waits for it. A revision is read once, and kept as long as the server runs. So is a revision that git does not have:
it takes away its own estimate only, and is not asked for again. A call that fails is made again at the next request; after a call given up
at 3 seconds, git is not called for this in that repository for one minute. git is never called where another repository stands. Each time,
the amounts are there all the same, and the terminal of the server says once what could not be read.

### The page

`/costs` is a live page, "Costs" in the bar, after "Ideas". It asks for the costs again at each message of the feed, and keeps the last answer
when the reader leaves it, so that Back from the page of a run finds the same place. It has two blocks, and no other.

- **At the top**, once: "Amounts are at API prices: not your bill if you pay a subscription. A session counts once it is closed." Then, when
  there are some among the sessions shown, how many have no known amount and are in no total; and, in All, how many have no known date and are
  in the total but in no bar. A session is counted in this second number only when its amount is known.
- **The filters**, on both blocks together: the period, 7 days, 14 days, the default, or All; the repository, when there are several; the
  type; and words on the name or the address, by the rule of the filter of Ideas. "7 days" is today and the six days before, in the time zone
  of the browser with the clock of the server. A session without a date of closure is in All only.
- **The total**, with the number of sessions, then **one bar for each day** of the period, each with its amount written. A day without a
  closed session has no bar and says "none"; one whose amounts are all unknown says "unknown". Once the first closure of all, whatever the
  filters, is more than 31 days old, All has one bar for each week, from Monday; before that, one for each day from that closure. On a narrow
  screen only the bars scroll sideways, inside their block, opened at the last one. The bars are not repeated as a table.
- **The table**: session, closed, time, cost. Under the name, its type and its repository; under the time and the cost, "estimated" and the
  figure, when there is one. A reopened session says "reopened" in the place of the estimate, and has no time. The name of a run leads to its
  page. Each header sorts, both ways; the one in use has a sign, ▲ or ▼, and `aria-sort`. The default is the last closed first. An unknown value
  is last both ways. Ten rows, then "Show all 41", which "Show the first 10" undoes.
- **The address** holds the period, the repository, the type, the words, the sort and "Show all", the default ones left out:
  `?period=7&repo=web&type=run&q=plum&sort=cost&order=asc&show=all`. It changes without a new entry in the history and without a move of the
  page. A value that means nothing there is ignored.
- **Amounts.** Unknown when `cost` is null or `{}`, or `usd` is null, whatever `whole` says. An amount that is not whole says "at least", and
  so does each total or bar that holds one. An amount of the table has two decimals, a total or a bar has none from 10 $; they are added first
  and rounded last. What a row does not know is a dash, read "unknown" by a screen reader.
- **Without anything to show**, never 0 $: "Unknown: the costs have not been read." or "cannot be read now."; "No session with a conversation
  is closed yet."; "No closed session matches the period and the filters."; and before schema 7, "This registry keeps no cost: jorch 0.2.0 or
  later keeps what each closed session has cost."

An update takes neither the focus, the text being typed nor the rows shown, and does not move the bars. When the row that has the focus leaves
the first ten, the focus goes to "Show all".

Left aside: the cost by model, by plan or by repository, the tokens, open sessions, an export, and an amount on another page.

## Several repositories

Where this section says something else than a section above, it wins.

From schema 6, one orchestrator leads all the repositories that jorch knows, and each has a short name, `repo.label`. All that follows is for schema 6 and later: a
registry of a former schema gives the pages described above, also with several repositories. **"Several"** is two rows at least in the table `repo`, whether or not work
is open there.

With one repository, every page is word for word the one of schema 5, but for what is new to say: "What a repository lacks" and "Held by jorch" below, and the boxes and the line of Ideas in a registry
that never had an orchestrator, where `jorch idea` now acts on the only repository.

### Names

With several, the server gives each name ready to be read, in the forms of jorch. With one, or for a repository without a row or without a `label`, the name is the bare one, as before.

| What | With several | Where |
| --- | --- | --- |
| A plan | `web:pruning` | everywhere a page names one: gates, runs, slots, Queue, prerequisites, abandoned ones included, instructions, requests, notes, Plans, the page of a run |
| A repository | `web: /made/up/web`, as in `jorch repo list` | the "Repository" of a plan, the scope of an instruction, the group of Ideas |
| A repository whose folder another one has taken | `web: gone from /made/up/web` | the same places. Its `path` is `/made/up/web//(web)`, which is no folder: no page shows it |
| A session, but an orchestrator | `S2 pruning (web)`, from `session.repo` | everywhere a page gives the name of a session |
| An orchestrator | `S1 MAIN`: its folder is only where it runs | the same places |
| The file that a request is about, when it has a `revision` | `web:docs/plans/pruning.md`, from `request.repo` | "About" |

- The file of a plan stays bare: its name or its repository is beside it.
- A `go` gate without a plan, for a talk or a framing, has one more line, "Repository", from `gate.repo`. Any other gate has its repository in the name of its plan or of its session. One that an
  orchestrator asks about neither has none to say.
- The id of a plan has no `:`. A name with one is so the full name of a plan.
- In Plans, the live runs, and the plans that neither run nor wait, are sorted by the name shown.
- In the scope of an instruction, the full name of a plan stands alone, without its repository between brackets.

### What a new go, an instruction and a withdrawal become

- **A new go** is asked by the present orchestrator, whatever the repository of the plan and the folder where the orchestrator runs. Once there has been an orchestrator, the page never gives `jorch start` for it: only the first
  two cases of "Slots and queue" are left, "tell the orchestrator" and "once the orchestrator is back". The command stays in "Restart the orchestrator", for one that is gone, and, as before, for a plan of a
  registry that never had an orchestrator: it closes none there.
- **An instruction** holds a start by its target alone, the plan or the session to resume. That the living orchestrator runs in a repository of its scope holds nothing elsewhere. The orchestrator still
  owes the acknowledgement of an instruction on the repository where it runs, as before.
- **`jorch gate withdraw`** is exact with the full name: the page then leaves out "Look on Plans first…".

### What a repository lacks

jorch starts nothing in a repository that is gone, has no trunk, has no `jorch.json` that it can use, or is not approved in Claude Code. The page looks at each repository where work is **open**: a
session not closed, a plan `queued` or `running`, or a `go` gate without a plan with `decision = 'go'` and `executed = 0`. The first line that is true counts, and a line that cannot be told is passed over:

| Lack | Rule | The page says | You |
| --- | --- | --- | --- |
| Folder taken | its `path` holds `//`. git is never called there, by any page | it is gone from `<folder>`, where another repository stands | give its new folder: `jorch repo move web <its new path>` |
| Gone | the first call of git exits with 128, or its first line is not `path`, or the two others differ: jorch wants a main checkout in this very folder | it is no longer in `<path>` | the same. Without a `root`, jorch refuses that: put its folder back in `<path>`, run `jorch repo add <path>`, then move it again and run `jorch repo move web <its new path>` |
| Another one | the second call exits with 1. Only with a `root` | `<path>` does not hold its first commit: another repository stands there, or its history was made again | if it has moved, the same. If its history was made again there, end its work first, then run `jorch repo add <path> --name web` |
| No trunk | the third call exits with 1 | it has no branch `<trunk>` | put the branch back, or give another one: `jorch repo add <path> --trunk <its branch>` |
| `jorch.json` | the code `no-project-file` or `bad-project-file` for one of its plans in the queue | jorch finds no jorch.json that it can use on `<trunk>` | `jorch repo list` says what is wrong: correct it there, by a commit of yours. Then run `jorch status`, for jorch to look again |
| Not approved | the code `not-trusted` for one of its plans in the queue | it is not approved in Claude Code | start `claude` once in `<path>`, and accept its trust question. Then run `jorch status`, for jorch to look again |

- **The command** of the entry is the `jorch repo move` of the first three lines, and the `jorch repo add … --trunk` of the fourth. The other commands are only in the
  sentence that says when to run them: `jorch repo add <path> --name web`, run while `web` has only moved, is refused by jorch while work is open there; once that work is
  ended, it would give the name of `web` to the repository that stands there. "Gone" without a `root` has no command apart: its three steps are in the sentence. Nor have
  the last two lines. Wherever a command holds a path, apart or in the sentence, the path is quoted for the shell, as that of "Restart the orchestrator".
- **The three calls of git**, after the transaction, with the environment, the limit and the minute of silence of "Slots and queue":
  `git rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir`, `git rev-parse --verify --quiet <root>^{commit}` and
  `git rev-parse --verify --quiet refs/heads/<trunk>^{commit}`. They are made side by side, with those of the plans, so that no read holds the server longer than before.
- **The codes** come from the `object` of the last `slot-free`, `<id>:<code>`, which jorch writes again each time it looks. Whether Claude Code approves a folder is in a file that the console does not
  read, since it holds private things, and what jorch accepts in a `jorch.json` changes with its version. Two limits: without an orchestrator, a code stays until the next command of jorch;
  and while the slots are full, jorch does not look at a plan that it did not hold yet.
- **In Waiting for you**, one entry for each of these repositories, by its short name, after the setting and before the orchestrator, which jorch may refuse to restart until then: "jorch cannot work in
  the repository web", what is wrong, what to do, and the command if there is one. It is there with one repository too, under its short name, which the command needs, but then only while one of its plans is in the queue: a session alone adds nothing, and `jorch status` lists it. It has no time.
- **In Queue**, the plans of this repository wait for "its repository", the first of the waits. Who moves: you. The entry above is theirs: they have none of their own.
- A session of this repository keeps its place and its "Next", although jorch refuses to resume it there until the repository is back.
- A repository that is not approved, with open work but no plan in the queue, is not seen: `jorch status` lists it.

### Held by jorch

A code of the last `slot-free` that this page does not work out by itself holds the plan too: any but `revision-changed`, `unreadable`, `no-plan`, `prerequisite`, `bad-config`, `moved`, `no-trunk`, `over-quota` and the three of the table above. This wait, "jorch refuses to start it",
comes after Unreadable and before Prerequisite. The plan has its entry in Waiting for you, as one that has Changed, which leaves in the same way once a new go is asked. What the entry says of a file that was moved, or of a plan that
is gone for good, is not for this wait: its file is there.

| Code | The page says | You |
| --- | --- | --- |
| `plan-tier` | the level that it asks has no model in the policy of jorch | give this tier a model in `setup/model-policy.toml` of jorch, then run `jorch status`; or have a new go asked with another level |
| any other | jorch refuses it, with the code `<code>` | read `jorch status`, which says why. If its text is to change, correct it on the trunk by a commit of yours, then have a new go asked |

The order of the waits is then: repository, changed, unreadable, refused, prerequisite, instruction, setting, slot, ceiling.

### Ideas with several repositories

`jorch idea` acts on the repository that `--repo` names, on the only one there is, or, typed by the human, on the one of the current folder. So from schema 6:

- each repository has its boxes, and no group says that `jorch idea` acts elsewhere;
- with several, the lines are `jorch idea --drop --repo web <name>...` and `jorch idea --repo web "<title>"`, to run in any folder. With one, they are as before;
- the title of a group is `web: <path>`, with the number of its open ideas;
- with several, a repository whose folder is taken, or that does not hold its first commit, has a problem in the words of "What a repository lacks", without its "You": else the page would show, and offer to
  set aside, the ideas of another repository. The first commit is asked for beside `ls-tree`, at each request, by the second call above: only its exit code 1 counts;
- what is kept from one read to the next is by path, trunk and first commit: a folder may have another repository than before;
- what the reader has ticked or opened, the page keeps by the `key` of the repository and the name of the idea. The server makes this key from the path, the short name and the first commit of the row,
  so nothing is lost when a second repository comes, and no tick passes once the registry has another first commit or another short name for the path: the short name is there for a clone, which has
  the same first commit and may take the path. Before schema 6, the key is made from the path alone. A rename of the repository, or the upgrade of the registry to schema 6, changes the key: what was
  ticked or opened is then lost.

### What the server gives with several

```ts
type Wait =
  | { kind: 'repository'; name: string; problem: string; act: string; command: string | null; since: null } // `name`: the short one; `act`: what to do, as a sentence
  | { kind: 'gate'; repo?: string } // of a `go` without a plan, with several repositories
  | { kind: 'plan'; cause: 'refused'; act: string | null }; // one more cause; `act` with it only
interface Queued { wait: 'repository' | 'refused' } // two more waits, whose `next` is `human` and whose `problem` is what is wrong
// `key`: by which the page keeps what is ticked or opened, given on every schema and not shown; `title`: how the page says it;
// `name`: for `--repo`, null when it is not needed.
interface IdeaRepo { key: string; title: string; name: string | null }
```

A `repo` is what the table of the names gives, no longer a path that a program could use. It still tells two repositories apart. `IdeaRepo.path` stays the path, by which the page knows the group, and is not shown when there are several.
`acts` is `path` itself from schema 6 on.

Left aside: `jorch repo add` and `jorch repo list` as pages; a filter by repository; the files that a queued plan shares with a live run.

## The level asked for

Where this section says something else than a section above, it wins.

From schema 6, a go may ask the level at which the work of a plan is written: a `tier`, whose model the human gives in the policy of jorch, and an `effort`. So may the text of a plan. The page says what was
**asked**, never the model, which only the installed jorch knows. When nothing was asked, there is no word of it.

**The rule**, as `levelOf` in `src/plan.mjs` of jorch, for each of the two by itself: `gate.tier` or `gate.effort` of the last go of the plan at this revision, by `decided_at` then `id`, among the gates with `type = 'go'` and
`decision = 'go'`; when it is NULL there, or without such a go, the line `- tier:` or `- effort:` of the text of the plan at this revision; else nothing was asked. In the text, only the fields of the task count: what follows the heading
`## Task` and the empty lines after it, down to the next empty line. A field may go on over lines that start with two spaces or more, joined by one space.

- **In Queue**, for the plan at `plan.revision`. The text is the one already read for `requires`: no call more. A plan whose text is not read, because it has changed or git does not answer, has what its go
  asks, and no word for the rest.
- **On the page of a run**, in the header, for `run.revision`. While the run is live: as jorch, for its next start, so without any go when the plan is `no go`. Once it is over: the last go decided before `session.closed_at`, or the last one when
  that is NULL, whatever became of the plan since. The text comes from `git cat-file blob <revision>` in the repository of the
  plan, once for each revision, with the environment and the limit of "Slots and queue": it is the same memory as that of Queue, and a read that fails is made again with a later one, after the minute without calls if one was given up.
  When it cannot be read, a part that the go does not give is "unknown".

**The words**: "Level asked for: tier heavy, effort high". A part that was not asked is left out, and so is the line when neither was.

```ts
interface Queued { level: string | null }
interface RunDetail { level: string | null }
```

Left aside: the level of a talk or of a framing, in `session.tier` and `session.effort`; the level in the question of a go, whose text says it; the usual level of a role.

## A closure agreed ahead

From its version 0.2.0, jorch lets the human agree ahead to the closure of each finished talk or framing, and of each orchestrator that has handed
its job over; from its version 0.3.0, of each finished run too. The schema does not change for it: this
yes is a row of `gate`. What it covers is told by the schema of the registry: 10 is that of jorch 0.3.0.

It is in force when the last `gate` with `type = 'closure'` and `target = 'S0'`, by `id` and whatever its state, has `decision = 'ahead'`, and when
its end has not passed. The end is its `subject`, a date in UTC, or an empty text when there is none. The last question counts: once it is asked again,
the former yes is over. The clock decides, at each read.

**On Sessions**, in Working, under the line of the slots, and only while it is in force: "You agreed ahead (G52) to the closure of each finished
talk, framing or run whose work is all on the trunk, and of each orchestrator that has handed its job over, until 25 Dec 2026, 08:00.", or
"until you take it back.", then "Not of a
session that you chose to keep open, nor of one where you have written since it finished.", then "To take it back, run this command in a
terminal.", with `jorch gate withdraw G52`. With schemas 2 to 9, the sentence says "to the closure of each finished talk or framing, and of each
orchestrator" instead, the rest as above: jorch closes no run this way there. For jorch, a session is also left out when your last answer about
its closure is no yes.

The question itself, with the target `S0`, is about no session in particular. It is in Waiting for you as any other gate, with its own words.

```ts
interface Overview { ahead: { gate: string; ends: number | null; runs?: true } | null } // `ends` null: until you take it back; `runs`: schema 10
```

Left aside: which orchestrator was closed by this yes, which the event `close` of jorch keeps.

## The acceptance

Where this section says something else than a section above, it wins.

A plan may ask that the human tries the work before it is merged: `acceptance: yes`, a later version of jorch than 0.1.0, with schema 5 as
before. The run asks a `gate` of the type `acceptance`, whose `subject` is the commit to try, and jorch merges this commit only on a yes to
it. A registry without such a gate shows nothing of what follows.

**The commit to try** is on the gate, in Waiting for you and on the page of the run, written whole. A talk that lands its work asks such a gate
too, of no plan: its `subject` is the commit, then one line for each test that jorch names with it, and the console shows the first line alone.

**Waits for your yes.** A run whose session is observed `waiting`, with an `acceptance` gate of its own that is `asked` with `tool_use` NULL,
says `◆` Waits for your yes, not merged instead of "waiting": in At rest, on Plans and in the header of its page. A gate with a `tool_use` has
its answer, which jorch has still to judge. When the plan file changes on the trunk meanwhile, the question stays open and the run still says
that it waits: jorch ends the question once it is answered.

**Merged without trying.** From jorch 0.3.0, the human may also answer the question of the acceptance by a yes to merge without trying the
work: its `decision` is `merge-untried`. It holds by the same rules as `accept`, below. Wherever the page of a run says "Accepted by you:
G<id>", it says for this yes "You agreed to its merge without trying it: G<id>".

**A merge refused for lack of a yes** has the code `not-accepted`. This is ordinary work, not a failure: its integration says `○` Not merged:
your yes was missing, in Working or At rest and on the page of the run, which keeps the code and the reason of jorch and says "Not a failure:
when this merge was asked, your word did not let this very commit land.": jorch 0.3.0 gives this code also for a plan whose trial is after
the merge, or that has none, when your last answer about the commit holds it back. The pill says what was so when jorch
refused it, which may be after its tests: a yes given since changes it only at the next merge.

**Accepted by you.** The console says so only when jorch would merge on that yes, as `checkAccepted` in `src/gates-about.mjs` of jorch judges it:

- the **last** `acceptance` gate, by `id`, of this plan at the revision of the run, whose `subject` is the commit that the worktree is at,
  has `decision = 'accept'` or `'merge-untried'`. It may be of another session of the plan. Any later question about this commit takes the yes back: answered "Not
  as it is", `lapsed`, unanswered, or answered and not judged yet;
- its `decided_at` is later than that of every gate of the plan with `type = 'go'` and `decision = 'go'`;
- the run is live, its session has not `reported`, the plan is `running` at the revision of the run, and no `integration` of the run has
  landed this commit (`integrated`, `pushed` or `reverted`). A go withdrawn ends the yes;
- the worktree is `owned`, on the branch of the run, and the plan file on the trunk still has the revision of the run.

The header of the page of the run then says "Accepted by you: G<id>. No merge of it is recorded yet.", with a link to the gate. A merge that
was cut just after it landed stays `prepared` until jorch looks again, so the page says no more than that. When git cannot answer, for the
worktree or for the trunk, and the rest of the rules are met, the header says that whether the yes holds cannot be told: nothing is claimed.

jorch has other conditions to merge, which say nothing of the yes and which the console does not read: the criterion and the tests, files not
committed, a conflict, an instruction that holds integrations.

**The evidence of a merge** has one more key when the plan asks: `"accepted": "G<id>"`. It is shown as "Accepted by you: G<id>", with a link
when the page has the gate. On an integration that has landed, it is the record of what jorch checked. On one that has not, it is what held
when the merge was prepared: the page says "Accepted by you" only while the same gate still gives a yes that holds, and else that it is not
confirmed to hold any more. Without the key, nothing changes. For a yes to merge without trying, the sentence is "You agreed to its merge
without trying it: G<id>", once, though the evidence has `untried` too. The `decision` of the gate tells which yes it was; when the page does
not have the gate, `untried` does.

**The reads of git**, on the page of a run only, and only when a yes meets all the rules that the registry alone can tell, with the
environment and the limit of those of "Slots and queue":

- `git -C <worktree> rev-parse HEAD --symbolic-full-name HEAD`: the commit of the worktree and the branch checked out there;
- `git -C <repo> rev-parse --verify --quiet refs/heads/<trunk>:<path>`: the revision of the plan file on the trunk.

A commit made in the worktree changes nothing in the registry: the next message of the feed reads it.

| Sign and word | For |
| --- | --- |
| `◆` Waits for your yes, not merged | a run whose question of acceptance has no answer |
| `○` Not merged: your yes was missing | an integration refused with `not-accepted` |

```ts
type Wait = { kind: 'gate'; commit?: string }; // of an `acceptance` gate
interface Running { waitsForYes?: true; notAccepted?: true }
interface PlanRow { run: { waitsForYes?: true } | null }
interface GateRow { commit?: string; untried?: true } // `untried`: its `decision` is `merge-untried`
interface RunDetail { acceptance?: { waiting: boolean; accepted: string | null; untried?: true; unread: boolean } } // absent: nothing to say
```
