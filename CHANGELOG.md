# Changes

## [0.1.0]

First public version. The web console of jorch shows in your browser what the sessions of jorch do. It only reads.

- **Sessions.** What waits for you, what is stuck, what runs and which slots are held, the queue with what each plan waits for, and what was
  closed. When there are some, your instructions in force, the requests between sessions and the handovers.
- **A run**, from your go to its closure, and **Plans**, with their state and their notes.
- **Who pays** each session that runs or is stuck, and each run: an API key, or the Claude Code account.
- **Concepts.** The ideas of jorch, one short page each.

It needs Linux (WSL2 included), Node 24.15 and git, and reads the registry of jorch 0.1.0, schema 5, as well as the earlier schemas 2 to 4.
It listens on your machine only, without a password: another account of the machine can read it while it runs.
