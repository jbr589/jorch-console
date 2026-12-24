# jorch-console

The web console of [jorch](https://github.com/jbr589/jorch), which manages several coding agents side by side on your repository. It shows
in your browser what waits for you, what runs, what is stuck and what comes next. It only reads: you act in your terminal.

![The Sessions page of the console: a question that waits for your answer, nothing stuck, and the sessions that run](docs/sessions.png)

*The top of the Sessions page, on a made-up project.*

## What you see

- **Sessions** (`/sessions`): what waits for you, what is stuck, what runs and which slots are held, the queue with what each plan waits
  for, and what was closed. When there are some, also your instructions in force, the open requests between sessions, and the orchestrators
  that another one has relieved. Where an act of yours is needed, the page says which, often with the command to copy.
- **A run** (`/sessions/<address>`): its steps, from your go to its closure.
- **Plans** (`/plans`): each plan for which a go was asked, with its state, its last run and its notes.
- **Concepts** (`/`): the ideas of jorch, one short page each. To read them before you install anything, go to
  [the same pages in jorch](https://github.com/jbr589/jorch/tree/main/docs/concepts). They describe the whole model, parts not built yet
  included, such as epics: see also, in the README of jorch, [what it refuses](https://github.com/jbr589/jorch#what-it-refuses) and its
  [known limits](https://github.com/jbr589/jorch#known-limits).

Each session that runs or is stuck, and each run, says who pays it: an API key that you gave to jorch, or the Claude Code account, that is,
Claude Code as it is set up, with a subscription or a key of its own. The path of the key file is not sent to a page, unless a session or
you have written it in a text that the page shows.

## What it needs

- [jorch](https://github.com/jbr589/jorch#readme) **0.1.0**, whose registry has schema 5 (`jorch version` prints both).
- The machine where jorch runs, and the same user account: the console reads the files of jorch.
- **Linux**, WSL2 included.
- **Node 24.15 or later** and **git**, as jorch. A machine that runs jorch has both. On Ubuntu 24.04 or Debian 12, and later,
  `sudo apt update && sudo apt install curl git` brings git, and `curl`, which the installer of [nvm](https://github.com/nvm-sh/nvm) uses;
  `nvm install 24` then installs Node.
- A browser.

## Install and run

```sh
git clone --branch v0.1.0 --depth 1 https://github.com/jbr589/jorch-console.git
cd jorch-console
npm ci
npm run build
npm start
```

git says that you are in a `detached HEAD` state: this is normal with a tag. `npm ci` downloads the tools that build the pages. `npm start`
prints `console: http://127.0.0.1:4174/`: open [http://127.0.0.1:4174/sessions](http://127.0.0.1:4174/sessions). The server runs until
Ctrl+C. The next time, `npm start` in this folder is enough.

- **Another port:** `PORT=4180 npm start`.
- **Another folder of jorch:** the console reads `registry.db` in `JORCH_STATE_DIR`, else `$XDG_STATE_HOME/jorch`, else
  `~/.local/state/jorch`, as jorch does. If you start jorch with one of these variables, start the console with it too.
- **Before jorch has run for the first time,** the live pages say `No registry`. Once `jorch status` or `jorch start` has made the
  registry, they fill up by themselves; without an orchestrator, they say to start one.

## When the schema is another one

A later version of jorch may change the schema of its registry. The live pages then read nothing, and say `Other schema` at their top,
with, for a schema 6:

> The registry has schema 6 and the console reads schemas 2, 3, 4 and 5: update the one that is behind.

To update the console, stop the server with Ctrl+C, then, in its folder, take the tag of the new version, here `v0.2.0`:

```sh
git fetch --depth 1 origin tag v0.2.0
git switch --detach v0.2.0
npm ci
npm run build
npm start
```

## What to know

- **Another account of the machine can read the console while it runs.** It listens on this machine only, and asks for no password.
- It never writes in the registry, creates no file beside it and never runs the `jorch` command.
- To read the plans that wait, it **runs git** in their repository, for two reads that write nothing and ask no network.
- The pages load nothing from outside your machine.
- **"Waiting for you" does not list everything.** It leaves out the permission prompts of a session, the questions that it asks in a dialog
  without jorch, and some of what jorch has to tell you: a turn of a run that failed or that you stopped, an answer that nothing proves to
  be yours, an orchestrator that is out of reach or late. `jorch status`, in a terminal, lists these too. Neither sees a question written as
  plain text, nor a failed turn outside a run when the Claude Code account pays: look also at the windows of your sessions before you
  conclude that nothing waits for you.
- A browser keeps six connections to the server, and each tab on a live page holds one. With six such tabs, a seventh stays blank or waits
  until you close one.
- It shows no cost: the registry holds none, and the "Costs" tab of the top bar is not built.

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
