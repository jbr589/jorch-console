// The server of the console, run for one test on a free port, with a made-up registry: the live pages have no preview.
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test as base } from '@playwright/test';
import { liveRun, makeRegistry, temporary } from '../../test/support/registry.mjs';

export interface Registry { dir: string; file: string; exec(sql: string): void }
export interface Live {
  url: string;
  port: number;
  registry: Registry;
  /** The process now running: a test may suspend it. */
  server: () => ChildProcess;
  /** The folder of the built site that the server serves. */
  site: string;
  stop: () => Promise<void>;
  /** Starts it again, on the same port. */
  start: () => Promise<void>;
}

// Never the real registry: what jorch told the session that runs the tests is taken away.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('JORCH_')));

/** Loaded by node before the server: its clock is at `at` when it starts, and goes on. */
const clockAt = (at: number) => `--import=data:text/javascript,const now=Date.now,ahead=${at}-now();Date.now=()=>now()+ahead`;

async function serve(dir: string, port: number, cwd: string, read = dir, at = 0): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(process.execPath, [...(at ? [clockAt(at)] : []), resolve('server/server.mjs')], {
    cwd,
    // Its home is the folder of the registry: its git reads no configuration of the machine.
    env: { ...env, PORT: String(port), JORCH_STATE_DIR: read, HOME: dir, XDG_CONFIG_HOME: dir }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  for await (const chunk of child.stdout!.iterator({ destroyOnReturn: false })) {
    out += chunk;
    const listening = out.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
    if (listening) return { child, port: Number(listening[1]) };
  }
  throw new Error(`the server of the console has not started: ${out}`);
}

export const test = base.extend<{ live: Live; schema: number; rebuilt: boolean; absent: string; at: number }>({
  // The schema of the registry: the last one, unless a test asks for a former one.
  schema: [10, { option: true }],
  // A test that changes the built site has a server of its own copy: the other ones read `dist`.
  rebuilt: [false, { option: true }],
  // The server reads instead a folder of this name, under that of the registry, which is not there.
  absent: ['', { option: true }],
  // The time of the clock of the server: that of the machine, unless a test asks for another one.
  at: [0, { option: true }],
  live: async ({ schema, rebuilt, absent, at }, use) => {
    const cleanups: (() => void)[] = [];
    const after = { after: (one: () => void) => cleanups.push(one) };
    const registry = makeRegistry(after, { timeout: 5000, schema });
    liveRun(registry);
    const cwd = rebuilt ? temporary(after) : process.cwd();
    if (rebuilt) cpSync('dist/browser', join(cwd, 'dist/browser'), { recursive: true });
    const read = join(registry.dir, absent);
    let running = await serve(registry.dir, 0, cwd, read, at);
    const { port } = running;
    const stop = async () => {
      const { child } = running;
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, 'close');
      child.kill('SIGKILL');
      await closed;
    };
    await use({
      url: `http://127.0.0.1:${port}`, port, registry, stop, site: join(cwd, 'dist/browser'),
      server: () => running.child,
      start: async () => { running = await serve(registry.dir, port, cwd, read, at); },
    });
    await stop();
    cleanups.forEach((one) => one());
  },
});

/** A writer killed in the middle of its transaction: it leaves its journal, and the registry needs a recovery. */
export function killWriter({ file }: Registry): void {
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
    db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE');
    const insert = db.prepare('INSERT INTO repo (path, trunk) VALUES (?, ?)');
    for (let i = 0; i < 2000; i += 1) insert.run(String(i).padEnd(500, 'x'), 'main');
    process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['-e', script, file], { timeout: 60_000 });
}
