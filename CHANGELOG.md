# Changes

## [0.3.0]

This version goes with jorch 0.3.0. From 0.2.0 or 0.1.0, update the console first, then jorch: the console 0.2.0 cannot read the registry
of jorch 0.3.0. The README says how.

- **The last version in this form.** The README says it at its top: the console is being rebuilt around one page, your sessions, live. The
  other pages will go, and what proves useful will come back one piece at a time.
- **The trials of jorch 0.3.0 are not followed.** The console lists no trial, and does not say that a run waits for you as long as jorch has
  asked no question about its work. It counts the slot of a run whose trial you have put off, so it may show more slots held than there are,
  or say that a plan waits for a free slot when it can start. Such a run whose agent has stopped may be in Stuck, while jorch leaves it at
  rest until you try. `jorch status` has the true state.
- **The evidence of a merge of jorch 0.3.0** is read on the page of a run: the numbers of findings, the yes by which they are delivered, the
  whole suite green on the merge, and work that you had not tried.
- **A merge without trying.** Your yes to merge the work without trying it holds as your yes to accept it: the page of the run says "You agreed
  to its merge without trying it".
- **Decision to apply** is said only of a go to withdraw or a plan to abandon: a run that works after your yes to deliver its findings is not
  in Stuck.
- **The yes given ahead** says, with a registry of schema 10, that it covers the finished runs whose work is all on the trunk.
- **The mouse in the terminal screen.** A click chooses a line, a click on the chosen one or two quick clicks open its window, and the wheel moves
  the choice over the lists and scrolls a detail that is too high, as `d` and `u` do; a line says where there is more. `m` turns the mouse off to
  select text, and a command of the detail is then copied as one line. What has not changed on the screen is no longer written again. A touch counts
  only if the terminal application sends it as a click.
- **A first screen in the terminal.** `npm run terminal` shows what waits for you, what is stuck, at work and at rest, and the queue, with the
  detail of the chosen line, and Enter opens the window of its session with `jorch show`, the one command of jorch that it runs. It needs no
  browser, no `npm ci` and no build. It follows the registry as the pages do, from 60 columns and 20 lines.
- **Costs.** A new page shows what your closed sessions have cost, at API prices: the total with a bar for each day, then a table of the
  sessions with their time and cost, beside the estimate of the plan for a run. It filters by period, repository, type and words, sorts by any
  column, and keeps the choice in its address. "Costs" is now a link of the bar. It reads the texts of the plans of closed runs with git, and
  needs a registry of schema 7 or later. What OpenCode has used is not in the amounts.
- **A logo and a tab icon.** The README shows the logo of the console, and the tab of the browser has its icon, in the dark or the light form
  by the theme of the browser, not by the theme chosen in the console.
- **The Claude quota.** On Sessions, under the slots: the share of the week used, the part of it used today, the reset, the time of the reading,
  the window of 5 hours when there is one, and the ceiling of the day, with what you have said of it: your correction, your yes until midnight or
  your wait. A plan held by the ceiling says in the queue that it waits for you, with one entry in Waiting for you, or for tomorrow once you have
  said to wait. The share is that of a Claude subscription, and needs jorch 0.3.0: with an older one, the page says that it is not read yet.
- **The question that waits, in the header of a run.** While a gate of the run waits for its answer, its page says "Waits for your answer: G7" under
  the line of the connection, and the number leads to the gate. Without one, there is no line.
- **More links to touch.** On Sessions, the name of a plan and the type of a gate are 44 px high to touch, as the name of a plan in the header of the
  page of a run. None is over another place to touch, and no entry is more than 12 px higher.
- **Schema 10 of the registry**, that of jorch 0.3.0. The console reads schemas 2 to 10, so it can be updated before jorch. Schemas 8 and 9,
  which no released jorch writes, are read too. Schema 8 keeps whether Claude in Chrome is asked for a talk or a framing, which no page shows
  as such. Schema 9 keeps which model of OpenCode writes a task, and what jorch keeps of its calls. Schema 10 keeps the trial of the work of a
  run, which you run with `jorch try`. Nothing that schemas 9 and 10 add is sent to the browser. On Sessions, "Last act" says in words that
  writing by OpenCode was asked or has ended, or that a trial was shown to you.
- **The commit to try of a talk.** Under "Commit to try", the question of a talk shows its commit alone, without the paths of the tests that
  jorch writes with it.
- **The views at 360 px, in a wider font.** Under 480 px, the links of the bar are at 13 px instead of 14: with the number in "Sessions (12)",
  "Costs" no longer runs past its row, where it was cut, in a font as wide as DejaVu Sans.
- **Concept pages** brought up to date with jorch 0.3.0: the introduction, cost, epics, gates, guards, integration, plans, the queue,
  sessions, tasks and typed agents. They say what is not built yet.

## [0.2.0]

- **Within reach on a tablet.** A command that Sessions, the page of a run or Ideas gives in a block of its own has a button "Copy", which copies it
  to the letter; one that a sentence only names has none. When the browser refuses, the page says so and selects the command. For a screen reader,
  each button is named by its word and its command. On Sessions and Plans, a link to a session is 44 px high to touch. The type of a gate leads to
  the concept page of the gates, and the name of a plan to its row on Plans.
- **The focus is not lost on Sessions.** When an update takes away what has it, a link, a button or a summary, it goes to the same link, else to a
  title: of its entry, of its session where it is now, of its group, or of the page. The page does not scroll.
- **Ideas: the line to copy stays in view.** It is at the bottom of the window as soon as an idea is ticked, one line for each repository, with how
  many ideas it sets aside. A sign beside each title shows that it opens, a folded card is lower and says the name of its file only once open, and
  the filter is a panel like the others.
- **Schema 6 of the registry**, for several repositories under one orchestrator. The console reads schemas 2 to 7, so it can be installed
  before jorch is upgraded. Schema 7 keeps what each closed session has cost, which the console does not show yet.
- **Five numbers in view.** Sessions keeps them under the bar: for you, stuck, working, at rest, queued. Each one leads to its group. Beside
  the titles, the oldest question, the oldest sign of life, and how many plans of the queue wait for you. In a window less than 30rem high there
  is no banner.
- **The number that waits, in the menu.** "Sessions (5)" on every live page, while it is `Live`.
- **A shorter Sessions, in the order of what matters.** A question, open points and a request of more than ten lines show ten, then "Read all".
  Instructions in force come after At rest, their sessions folded under how many have acknowledged. From 1200 px wide, Stuck, Working, At rest,
  Queue and Recently closed are in two columns, and no text is wider than 75 characters. "Last act" is said in words. A closed session says when,
  and "never started" or "abandoned"; the title says how many are closed when it shows the last five.
- **Work told from rest.** Sessions has Working and At rest in the place of Running. A session that does nothing is no longer shown "active":
  it is "At rest", "Silent" after 2 hours without a sign of life in a turn, or "Unknown", on Sessions, Plans and the page of a run. A card
  says its last sign of life and leaves out the lines that have nothing to say.
- **A question with its answers.** A question of jorch says who asks, gives its answers and `jorch show <address>`, the command for the
  window where to answer, on Sessions and on the page of its run.
- **A go or a closure only announced, apart.** What the orchestrator announces in writing, without a question on screen, a go or, from jorch
  0.2.0, the closure of finished sessions, is no longer counted nor shown as a question: it is under the list of Waiting for you, with the words
  that give it, and the orchestrator is no longer "waiting". On the page of a run, a go given in writing shows "Your words" in a quote.
- **Whose words they are.** What a session wrote, a question, open points or a request, is in a quote with who wrote it.
- **What must be seen first.** What waits for you and what is stuck have a thick edge. A stuck entry says its plan and its last sign of life.
- **The level asked for a plan.** With schema 6, Queue and the page of a run say the tier and the effort that the go or the text of the plan
  asks, such as `tier heavy, effort high`, and nothing when neither was asked.
- **Several repositories.** With several of them, the pages give a plan as `web:pruning`, a repository with its short name, and a session
  with that of its repository. A repository where jorch cannot work, gone, taken by another one, without its trunk, without a `jorch.json`
  that it can use or not approved, waits for you, with what to do; so does a plan that jorch refuses to start. A new go is no longer asked
  with `jorch start`: the one orchestrator asks it. An instruction on the repository where the orchestrator runs no longer holds the others.
  On Ideas, each repository has its boxes, and its line names it.
- **Work of others taken out.** When a merge removes or rewrites lines that others had landed, which a later version of jorch than 0.1.0
  records, the page of a run names each file, or says `unknown`, instead of showing the evidence as raw JSON.
- **Concept pages** brought up to date with jorch 0.2.0: costs, gates, handover, ideas, integration, the orchestrator, plans, the queue and
  tasks.
- **Ideas.** A new page with the ideas of each repository that jorch knows, read from its trunk. It gives the command that sets aside those
  that you tick. The other pages have it in the top bar, where, under 640 px, the name of the console and "Costs soon" now make room.
- **Less to send.** An open page is no longer sent again what it already has: with nothing changed, a message of the feed leaves the overview out
  and is under 200 bytes, and the page of a run and Ideas get an empty answer. This counts on a tablet, through a mobile network.
- **A lighter page.** The live pages no longer load the text of the concept pages. Two prices: once the server has stopped, Concepts does
  not open from a live page where no concept page was seen, and the bar says so; with six tabs on live pages, a click on Concepts in a tab
  that has shown no concept page waits until another tab is closed or leaves them.
- **The line of the connection** stays in view under the bar when the page scrolls, and what gets the focus or is reached by an anchor stops
  under it.
- **Times by the clock of the server.** Durations, and the date before a time, are right also when the clock of the browser is not, as on a tablet
  after a sleep. From 24 hours a duration is in days and hours, "3 days 4 h", and from 7 days in days. A time has no seconds, but for "Last read"
  and the events of a run. `npm start` also prints the address of Sessions and the folder of the registry that it reads, and under "No registry"
  the pages say that folder.
- **A page that is not up to date says so.** It says "Registry busy" when another program has kept the registry locked, and "Page out of date"
  when the site was built again since it was opened: reload it then. In both cases, and whenever it is not "Live", the title of the tab has no
  number.
- **Back on Sessions or Plans** from another page, you find what they showed, also once the server has stopped.
- **A shorter Plans, with a filter.** The plans that are done or abandoned are folded under the others, a filter finds a plan by its name, path or
  repository, a revision is its first 7 characters, and the notes say when only the last five of them are shown.
- **An entry that the page does not know** says so, instead of passing for a plan whose file has changed.
- **No frame.** No page of the console can be shown in a frame, so another page can neither show it nor take the connections that it
  needs to open. The view of an editor that shows a site in a frame cannot show the console either.
- **Closed to other pages.** A read under `/api/` that the browser says comes from another page is refused, so that page cannot tell which
  runs exist. The browser keeps none of these answers in its cache on the disk.
- **A link writes no title.** Under `/sessions/`, only `S` and digits is the address of a session: any other text gives "Page not found".
- **A tunnel with two ports** is told why it is refused: the refusal says to use the port of the server on your side too.
- **A closure agreed ahead.** Sessions says when you have agreed ahead to the closure of each finished talk or framing, and of each
  orchestrator that has handed its job over, until when, what it leaves out, and how to take it back.
- **A run that needs a new go waits for you.** A run whose go was withdrawn, and whose session is interrupted or has reported blocked or a
  question, has an entry in "Waiting for you": have a new go asked, or give the run up with `jorch abandon`. A plan that waits for a slot says
  who frees one: you, the orchestrator or nobody.
- **A run without its go says so.** While it is live, the header of its page has "Plan state" `no go`, and says that nothing of it goes on without a
  new go of its plan, until you have decided what becomes of the session. In Working and At rest, the line of the plan has the pill.
- **Why a plan that runs does not move.** On Plans, a plan that is `running` and whose run is stuck has the pill of the cause, such as "Failed twice".
- **Answered is not waiting.** A question that has your answer no longer makes its session "waiting". When the session is interrupted, Stuck says that
  jorch has not counted the answer yet, and no longer that the question cannot be answered.
- **A run that jorch is closing is not stuck.** Its work is over and its process is stopped: it is in At rest, with its stored state.
- **A session opened again after its run** says that its run is over, and no longer shows the task, the integration and the report of that run.
- **No command closes an orchestrator for nothing.** To have a new go asked, `jorch start` is given only when the last orchestrator is on
  another repository than the plan, up to schema 5. On the same one, and from schema 6, the page says whom to tell.

For a plan that asks your yes before its merge (`acceptance: yes`, a later version of jorch than 0.1.0):

- A question of acceptance shows the commit to try, and its run says that it waits for your yes and is not merged.
- A merge that jorch refused for lack of your yes is not shown as a failure.
- "Accepted by you" is said only while jorch would merge on that yes, and on the evidence of the merge.

A fix that does not depend on it: the evidence of a merge made after other work had landed was shown as raw JSON.

## [0.1.0]

First public version. The web console of jorch shows in your browser what the sessions of jorch do. It only reads.

- **Sessions.** What waits for you, what is stuck, what runs and which slots are held, the queue with what each plan waits for, and what was
  closed. When there are some, your instructions in force, the requests between sessions and the handovers.
- **A run**, from your go to its closure, and **Plans**, with their state and their notes.
- **Who pays** each session that runs or is stuck, and each run: an API key, or the Claude Code account.
- **Concepts.** The ideas of jorch, one short page each.

It needs Linux (WSL2 included), Node 24.15 and git, and reads the registry of jorch 0.1.0, schema 5, as well as the earlier schemas 2 to 4.
It listens on your machine only, without a password: another account of the machine can read it while it runs.
