// Writes content/registry.lock.json, the last schema of the registry that the console reads, from the code of jorch at a commit:
//   node scripts/sync-registry.mjs --from <checkout of jorch> --at <commit>
// Its files are taken by git into a temporary folder, and run by a child process (--probe) that gets no more than PATH from here.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Why a command failed: what it said, and the signal that ended it, which it may not have said.
export const why = (error) => [error.signal && `killed by ${error.signal} ${error.code ?? ''}`, String(error.stderr ?? '')]
  .map((part) => part?.trim()).filter(Boolean).join('\n') || error.message;

export function readRegistry(repository, commit) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-registry-'));
  const run = (command, args, options) => execFileSync(command, args, { stdio: 'pipe', maxBuffer: 2 ** 28, ...options });
  try {
    // Named by its git directory: from a subfolder, `git archive` would take that folder alone.
    const gitDir = run('git', ['-C', repository, 'rev-parse', '--absolute-git-dir']).toString().trim();
    const git = (...args) => run('git', [`--git-dir=${gitDir}`, ...args]);
    const full = git('rev-parse', '--verify', `${commit}^{commit}`).toString().trim();
    run('tar', ['-x', '-C', dir], { input: git('archive', full) });
    const env = { PATH: process.env.PATH, JORCH_STATE_DIR: join(dir, '.state') };
    return { commit: full, ...JSON.parse(run(process.execPath, [import.meta.filename, '--probe', dir], { env, timeout: 60_000 })) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The schema of an empty registry, and what observedState says of every case. The cases hold no pid and no time.
async function probe(source) {
  const load = (name) => import(pathToFileURL(join(source, 'src', name)));
  // observedState has its own module in jorch now: at a former commit it is still in launch.mjs.
  const observed = existsSync(join(source, 'src/observed.mjs')) ? 'observed.mjs' : 'launch.mjs';
  const [{ openRegistry }, { identity }, { observedState }] = await Promise.all(['registry.mjs', 'hold.mjs', observed].map(load));
  // Never the folder of the environment: a probe run by hand would open, and upgrade, a real registry.
  const registry = openRegistry({ dir: join(source, '.state') });
  const objects = registry.all('SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name');
  const named = (type) => Object.fromEntries(objects.filter((object) => object.type === type).map((object) => [object.name, object.sql]));
  const sql = { table: named('table'), index: named('index'), trigger: named('trigger') };
  const columns = Object.fromEntries(Object.keys(sql.table).map((table) =>
    [table, registry.all('SELECT name FROM pragma_table_info(?)', table).map((column) => column.name)]));
  const { schema } = registry.get('SELECT schema FROM meta');
  registry.close();
  // The dead process has told its identity itself, then ended.
  const tell = `import(${JSON.stringify(pathToFileURL(join(source, 'src/hold.mjs')))}).then((hold) => process.stdout.write(hold.identity()))`;
  const [alive, dead] = [identity(), execFileSync(process.execPath, ['-e', tell], { encoding: 'utf8' })];
  const allowed = sql.table.session?.match(/\bstate\s+in\s*\(([^)]*)\)/i)?.[1] ?? '';
  const stored = [...allowed.matchAll(/'([^']*)'/g)].map(([, state]) => [state, state]);
  if (!stored.length) throw new Error('the stored states cannot be found: the SQL of session has no list `state IN (...)`');
  const later = Date.now() + 3_600_000;
  const dimensions = [
    stored,
    Object.entries({ none: [null, null], held: [alive, later], past: [alive, 0], dead: [dead, later] }),
    Object.entries({ none: null, alive, dead }),
    [['unasked', undefined], ['asked', {}]],
    [['no-dialog', null], ['dialog', '{"tool":"Bash","since":0}']],
  ];
  const cases = dimensions.reduce((heads, values) => heads.flatMap((head) => values.map((value) => [...head, value])), [[]]);
  const states = Object.fromEntries(cases.map((one) => {
    const [[, state], [, [holder, deadline]], [, known], [, gate], [, dialog]] = one;
    const session = { address: 'S1', state, holder, deadline, process: known, dialog };
    // No trial: the console does not say the wait of a trial.
    return [one.map(([name]) => name).join('/'), observedState({ get: () => gate, all: () => [] }, session)];
  }));
  process.stdout.write(JSON.stringify({ schema, sql, columns, states }));
}

if (import.meta.main) {
  const [flag, from, at, commit] = process.argv.slice(2);
  try {
    if (flag === '--probe') await probe(from);
    else if (flag !== '--from' || !from || at !== '--at' || !commit) {
      throw new Error('usage: sync-registry.mjs --from <checkout of jorch> --at <commit>');
    } else {
      const lock = readRegistry(from, commit);
      writeFileSync('content/registry.lock.json', `${JSON.stringify(lock, null, 2)}\n`);
      console.log(`sync-registry: schema ${lock.schema} at ${lock.commit}, ${Object.keys(lock.states).length} cases`);
    }
  } catch (error) {
    console.error(`sync-registry: ${why(error)}`);
    process.exitCode = 1;
  }
}
