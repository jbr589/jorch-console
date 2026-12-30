# jorch-console

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" width="320" alt="jorch-console">
</picture>

> **Alpha, under construction.** Anything here may still change. This version is the last one in this form. The console is being rebuilt
> around one page: your sessions, live. The other pages will go, and what proves useful will come back one piece at a time.

The web console of [jorch](https://github.com/jbr589/jorch), which manages several coding agents side by side on your repositories. It shows
in your browser what waits for you, what runs, what is stuck and what comes next. Its pages only read: you act in your terminal.

It also has one screen for the terminal, `npm run terminal`: what waits for you, what works and the queue, and Enter, or a second click,
opens the window of the chosen session.

![The Sessions page of the console, dark: the bar with Concepts, Sessions, Plans, Ideas and Costs; five numbers, 1 for you, 0 stuck, 2 working, 1 at rest and 0 queued; a question that the session EXPORT asks you, with its two answers and the command that shows its window; nothing stuck; the slots held, the share of the Claude quota used and the ceiling of the day; and two sessions that work, the orchestrator JORCH and the run SEARCH](docs/sessions.png)

*The top of the Sessions page, on a made-up project: the bar, the five numbers, a question with its answers, the slots and the quota, and the
sessions that work.*

## What you see

- **The terminal screen** (`npm run terminal`): the five numbers of Sessions; what waits for you, what is stuck, at work and at rest, and
  the queue, one line each; below, the detail of the chosen line, with a question and its answers, or the command to type. The arrows, or
  `j` and `k`, choose a line, Enter opens its window with `jorch show`, and `q` or Ctrl+C leaves. To come back from a window, detach from
  tmux with Ctrl+b then d. It needs a terminal of 60 columns and 20 lines.
  - **With the mouse,** a click chooses a line, and a click on the chosen one, or two quick clicks, open its window. The wheel moves the
    choice over the lists, and scrolls a detail that is too high; `d`, down, and `u`, up, scroll it from the keyboard. A touch counts only
    if your terminal application sends it as a click.
  - **To copy a command** of the detail, press `m`, which turns the mouse off, then select it as you do without the console: it is copied as
    one line, even when it takes several rows, unless it is higher than the detail. `m` turns the mouse on again, and the line of the keys, at
    the bottom, says which it is. While it is off, many terminals turn the wheel into arrows, which choose another line.
- **Sessions** (`/sessions`): five numbers that stay in view, for you, stuck, working, at rest and queued; then what waits for you, with the
  answers of each question, what is stuck, what works, what is at rest and which slots are held, the share of your Claude quota used with the
  ceiling of the day, the queue with what each plan waits for, and what was closed. The share is that of a Claude subscription, as jorch
  0.3.0 reads it: with an older jorch, the page says that it is not read yet. When there are some, also your instructions in force, the open requests between sessions, and the orchestrators that
  another one has relieved. A go or a closure that the orchestrator has only announced, without a question on screen, is apart, with the words
  that give it; a closure that you have agreed to ahead is said with what it covers. Where an act of yours is needed, the page says which,
  often with the command to copy.
- **A run** (`/sessions/<address>`): its steps, from your go to its closure. When its plan asks that you try the work before the merge, and
  once jorch has asked you about it: the commit to try, whether it waits for your yes, and whether that yes still holds.
- **Plans** (`/plans`): each plan for which a go was asked, with its state, its last run and its notes.
- **Costs** (`/costs`): what your closed sessions have cost, at API prices, which is not your bill if you pay a subscription: the total with
  a bar for each day, then a table with the time and the cost of each session, beside the estimate of its plan for a run. Over 7 days, 14
  days or all, by repository, type or words, sorted by any column; the address of the page keeps what you chose. It needs a jorch that keeps
  the costs, from 0.2.0. What OpenCode, another agent that jorch 0.3.0 can call, has used is not in these amounts.
- **Ideas** (`/ideas`): the ideas that `jorch idea` has captured in your repositories: the open ones, the oldest first, then the framed and
  the set aside. Tick some, and the page gives the command that sets them aside, to run in a terminal with jorch 0.2.0 or later. Up to
  schema 5 of the registry, `jorch idea` acts on the repository of your orchestrator alone, and only its ideas can be ticked. From schema
  6, those of each repository can, and with several the command names its repository.
- **Concepts** (`/`): the ideas of jorch, one short page each. To read them before you install anything, go to
  [the same pages in jorch](https://github.com/jbr589/jorch/tree/main/docs/concepts). They describe the whole model, parts not built yet
  included, such as epics: see also, in the README of jorch, [what it refuses](https://github.com/jbr589/jorch#what-it-refuses) and its
  [known limits](https://github.com/jbr589/jorch#known-limits).

From jorch 0.2.0, one orchestrator leads several repositories. With several of them, the pages give a plan, a repository and
a session by the names that jorch gives them, such as `web:pruning`. A repository where jorch cannot work waits for you: one that is
gone or without its trunk when work is open there, or, when it is the only one, when a plan is in its queue; one that is not approved,
or has no `jorch.json` that jorch can use, when a plan is in its queue. So does a plan that jorch refuses to start.

Each session that runs or is stuck, and each run, says who pays it: an API key that you gave to jorch, or the Claude Code account, that is,
Claude Code as it is set up, with a subscription or a key of its own. The path of the key file is not sent to a page, unless a session or
you have written it in a text that the page shows.

## What it needs

- [jorch](https://github.com/jbr589/jorch#readme) **0.3.0**, whose registry has schema 10. The console also reads that of jorch 0.2.0,
  schema 7, and of 0.1.0, schema 5 (`jorch version` prints both). It reads schemas 2 to 10, so it can be updated before jorch.
- The machine where jorch runs, and the same user account: the console reads the files of jorch.
- **Linux**, WSL2 included.
- **Node 24.15 or later** and **git**, as jorch. A machine that runs jorch has both. On Ubuntu 24.04 or Debian 12, and later,
  `sudo apt update && sudo apt install curl git` brings git, and `curl`, which the installer of [nvm](https://github.com/nvm-sh/nvm) uses;
  `nvm install 24` then installs Node.
- A browser, for the web pages. The terminal screen needs none, nor `npm ci` nor a build: only Node, this folder and, to open a window,
  `jorch`.

## Install and run

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/jbr589/jorch-console.git
cd jorch-console
npm ci
npm run build
npm start
```

git says that you are in a `detached HEAD` state: this is normal with a tag. `npm ci` downloads the tools that build the pages. `npm start`
prints its address, that of Sessions and the folder of jorch that it reads:

```
console: http://127.0.0.1:4174/
console: Sessions: http://127.0.0.1:4174/sessions
console: reads the registry in /made/up/state/jorch
```

Open [http://127.0.0.1:4174/sessions](http://127.0.0.1:4174/sessions). The server runs until Ctrl+C. The next time, `npm start` in this folder is
enough.

- **The terminal screen:** `npm run terminal` in this folder, without the server.
- **Another port:** `PORT=4180 npm start`.
- **Through a tunnel,** as from another machine with `ssh -L`, take the same port on both sides. On your machine, run
  `ssh -L 4174:127.0.0.1:4174 <machine>` (the usual port; `<machine>` runs the console), then open
  [http://localhost:4174/sessions](http://localhost:4174/sessions): the console answers on its own port only.
- **Another folder of jorch:** the console reads `registry.db` in `JORCH_STATE_DIR`, else `$XDG_STATE_HOME/jorch`, else
  `~/.local/state/jorch`, as jorch does. If you start jorch with one of these variables, start the console with it too.
- **Before jorch has run for the first time,** the live pages say `No registry`. Once `jorch status` or `jorch start` has made the
  registry, they fill up by themselves; without an orchestrator, they say to start one.

## Update, and come from 0.2.0 or 0.1.0

**From 0.2.0 or 0.1.0, update the console first, then jorch.** This console reads the registry of jorch 0.2.0 and 0.1.0 too, while the console
0.2.0 cannot read that of jorch 0.3.0, nor the console 0.1.0 that of jorch 0.2.0 or later. Once the console is updated as below,
[update jorch](https://github.com/jbr589/jorch/blob/main/docs/getting-started.md#update-jorch).

To update the console, stop the server with Ctrl+C, then, in its folder, take the tag of the new version, here `v0.3.0`:

```sh
git fetch --depth 1 origin tag v0.3.0
git switch --detach v0.3.0
npm ci
npm run build
npm start
```

Then reload the pages of the console that you had left open. A page that can tell says `Page out of date` until you do; one opened with version
0.1.0 cannot.

## When the schema is another one

A later version of jorch may change the schema of its registry. The live pages then read nothing, and say `Other schema` at their top,
with, for a schema 11:

> The registry has schema 11 and the console reads schemas 2, 3, 4, 5, 6, 7, 8, 9 and 10: update the one that is behind.

Update the console, [as above](#update-and-come-from-020-or-010), when it is the one behind.

## What to know

- **Another account of the machine can read the console while it runs.** It listens on this machine only, and asks for no password.
- It never writes in the registry and creates no file beside it. The server never runs the `jorch` command. The terminal screen runs one,
  `jorch show <address>`, when you press Enter or click to open a window, and never otherwise: as when you type it yourself, `jorch` may
  then write in the registry what was due.
- It **runs git** in your repositories: two reads for the plans that wait; from schema 6, three for each repository where work is open,
  or, when it is the only one, where a plan waits, to tell what it lacks; three for the ideas while the page Ideas is open, and, with
  several repositories, one more for each; for a run that you have accepted and that is not merged, where its worktree is and whether
  the plan on the trunk has changed; from schema 6, when the page of a run is opened, the text of its plan, once for each revision,
  for the level that it asks; and, while the page Costs is open, the text of the plan of each closed run, once for each revision, for its
  estimate. These reads write nothing and ask no network.
- The pages load nothing from outside your machine.
- **"Waiting for you" does not list everything.** It leaves out the permission prompts of a session, the questions that it asks in a dialog
  without jorch, and some of what jorch has to tell you: a turn of a run that failed or that you stopped, an answer that nothing proves to
  be yours, an orchestrator that is out of reach or late, what only you can settle for the push of a trunk. `jorch status`, in a terminal,
  lists these too. Neither sees a question written as plain text, nor a failed turn outside a run when the Claude Code account pays: look
  also at the windows of your sessions before you conclude that nothing waits for you.
- **The console does not follow the trials of jorch 0.3.0,** those of `jorch try`. `jorch status` lists them, and has the true count of
  the slots.
  - A run shows its work to try before it asks its question. Until jorch has asked, the console does not say that this run waits for you,
    on a page or in the terminal screen. It lists no trial, neither one put off nor one left for after the merge.
  - jorch gives back the slot of a run whose trial you have put off, while nothing works there. The console still counts it: it may show
    more slots held than there are, or say that a plan waits for a free slot when it can start.
  - Such a run whose agent has stopped may be in Stuck, as one that the orchestrator resumes, while jorch leaves it at rest until you try.
- **A repository where jorch cannot work may be on no page** although work is open there, when none of its plans is in the queue: one
  that is not approved, and your only repository when it is gone or without its trunk. `jorch status` lists it.
- A browser keeps six connections to the server, and each tab on a live page holds one. With six such tabs, a seventh stays blank or waits
  until you close one.

## Report a problem

Open an [issue](https://github.com/jbr589/jorch-console/issues) with what you did, what the page says, what the terminal of the server says,
and the output of `jorch version` and `node --version`. **Read them, and your screenshots, before you attach them**: they may hold paths of
your machine, the names of your plans and the text of your questions.

## Work on the console

It is an Angular application and a small server. The concept pages are written as static pages at build time: their text is readable without
the server and without JavaScript.

```sh
npm ci
npm run check     # private content, size ceiling, the copy of the pages, types, tests
npm run build     # the static site, in dist/browser
npm run preview   # serves the built site on http://127.0.0.1:4173
npx playwright install --with-deps chromium   # once, for the browser tests: it installs system packages too
npm run test:e2e  # the built site in a browser, on free ports: two suites can run at once on one machine
```

`check` refuses home paths, e-mail addresses and private hosts in the files. `JORCH_PRIVATE_TERMS` names a file of more patterns to refuse,
one per line. Where the variable `CI` is set, this file is required.

[How the live views are built](docs/live-views.md): what each one shows, how it reads the registry, and how to update what is
[copied from jorch](docs/live-views.md#what-is-copied-from-jorch), the concept pages and the description of the schema.

## License

Copyright 2026 Joffray Braga. Released under the [Apache License 2.0](LICENSE).
