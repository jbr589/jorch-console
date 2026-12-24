// Tells whether jorch differs from the concept pages that content/concepts.lock.json describes, and from the schema and the
// observed states of content/registry.lock.json. The latter are not compared with a repository that has no src/.
//   node scripts/concepts-drift.mjs --from <checkout of jorch>   against its origin/main: fetch it first
// Exit status: 0 up to date, 1 something differs, 2 jorch cannot be read (nothing compared) or run (schema not compared).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readRegistry, why } from './sync-registry.mjs';

const SOURCE = 'docs/concepts';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// The files of jorch and their hashes, the commit they were read at, and its registry: undefined without sources.
function read(from) {
  const commit = git('-C', from, 'rev-parse', '--verify', 'origin/main^{commit}').trim();
  const lines = git('-C', from, 'ls-tree', '-r', '-z', '--full-tree', commit, '--', SOURCE).split('\0').filter(Boolean);
  const files = Object.fromEntries(lines.map((line) => {
    const [meta, path] = line.split('\t');
    return [path.slice(SOURCE.length + 1), meta.split(' ')[2]];
  }));
  let registry;
  if (git('-C', from, 'ls-tree', '--full-tree', commit, '--', 'src')) {
    try { registry = readRegistry(from, commit); } catch (error) { registry = { failure: why(error) }; }
  }
  return { commit, files, registry };
}

// What differs between two sides, name by name. A list longer than `most` is cut, with a count of the rest.
function differences(locked, found, most = Infinity) {
  const names = [...new Set([...Object.keys(locked), ...Object.keys(found)])].sort();
  return [
    ['changed', (name) => name in locked && name in found && locked[name] !== found[name]],
    ['added', (name) => !(name in locked)],
    ['removed', (name) => !(name in found)],
  ].map(([kind, test]) => [kind, names.filter(test)]).filter(([, list]) => list.length)
    .map(([kind, list]) => `${kind}: ${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`);
}

// Each fact of the schema in a registry lock, under the name that a difference is told with.
const facts = ({ schema, sql, columns }) => Object.fromEntries(Object.entries({ schema: { number: schema }, ...sql, 'columns of': columns })
  .flatMap(([kind, named]) => Object.entries(named).map(([name, value]) => [`${kind} ${name}`, JSON.stringify(value)])));

const [flag, from] = process.argv.slice(2);
const locked = JSON.parse(readFileSync('content/concepts.lock.json', 'utf8')).files;
let jorch;
try {
  if (flag !== '--from' || !from) throw new Error('usage: concepts-drift.mjs --from <checkout of jorch>');
  jorch = read(from);
} catch (error) {
  console.error(`concepts-drift: jorch cannot be read, so nothing was compared.\n${why(error)}`);
  process.exit(2);
}

function report(subject, told, update) {
  if (!told.length) return console.log(`concepts-drift: ${subject} matches main of jorch (${jorch.commit})`);
  console.error(`concepts-drift: ${subject} differs from main of jorch (${jorch.commit}); ${told.join('; ')}.\n`
    + `Update it: node scripts/${update}`);
  process.exitCode = 1;
}

report('the copy', differences(locked, jorch.files), 'sync-concepts.mjs --from <checkout of jorch>');
const { registry } = jorch;
if (!registry) console.log('concepts-drift: main of jorch has no src/, so the schema was not compared');
else if ('failure' in registry) {
  console.error(`concepts-drift: the code of main of jorch cannot be run, so the schema was not compared.\n${registry.failure}`);
  process.exitCode ||= 2;
} else {
  const lock = JSON.parse(readFileSync('content/registry.lock.json', 'utf8'));
  // The answers are hundreds: theirs is the one list that is cut.
  const answers = differences(lock.states, registry.states, 12).map((told) => `answers ${told}`);
  report('the schema lock', [...differences(facts(lock), facts(registry)), ...answers],
    `sync-registry.mjs --from <checkout of jorch> --at ${jorch.commit}`);
}
