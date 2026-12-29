// Reads the registry of jorch without ever getting in its way: read-only, one transaction at a time, ended at once.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import second from '../content/registry-2.lock.json' with { type: 'json' };
import third from '../content/registry-3.lock.json' with { type: 'json' };
import fourth from '../content/registry-4.lock.json' with { type: 'json' };
import fifth from '../content/registry-5.lock.json' with { type: 'json' };
import sixth from '../content/registry-6.lock.json' with { type: 'json' };
import seventh from '../content/registry-7.lock.json' with { type: 'json' };
import eighth from '../content/registry-8.lock.json' with { type: 'json' };
import ninth from '../content/registry-9.lock.json' with { type: 'json' };
import lock from '../content/registry.lock.json' with { type: 'json' };

// The schemas that the console reads, each with its lock: jorch may be upgraded before the console, or after.
const LOCKS = [second, third, fourth, fifth, sixth, seventh, eighth, ninth, lock];

// Who pays a session, as `jorch status --json` says it, in the SQL of a query on `session`. The path of the key file is only looked
// at there: no answer of the server has it. Before schema 4, Claude Code always pays, as it is set up.
export const payerOf = (schema) => (schema >= 4 ? "iif(session.key_file <> '', 'key', 'claude')" : "'claude'");

// As jorch finds it.
export function registryDir(env = process.env) {
  const base = env.XDG_STATE_HOME || join(env.HOME || homedir(), '.local', 'state');
  return resolve(env.JORCH_STATE_DIR || join(base, 'jorch'));
}

// 776: a journal left by a writer that died, which a read-only connection cannot roll back.
const failure = ({ errcode }) => (errcode === 776 ? { status: 'needs-recovery' } : (errcode & 0xff) === 5 ? { status: 'busy' } : null);
const dataVersion = (db) => db.prepare('PRAGMA data_version').get().data_version;

// What the file answers instead of rows when it is not of the schema of a lock; an extra table or column is ignored.
function refusal(all) {
  const columns = new Set(all("SELECT t.name || '.' || c.name AS name FROM sqlite_schema t, pragma_table_info(t.name) c WHERE t.type = 'table'")
    .map((column) => column.name));
  if (![...columns].some((name) => name.startsWith('meta.'))) return { status: 'no-registry' };
  const found = columns.has('meta.schema') ? (all('SELECT schema FROM meta')[0]?.schema ?? null) : null;
  const held = LOCKS.find((one) => one.schema === found);
  const whole = held && Object.entries(held.columns).every(([table, names]) => names.every((name) => columns.has(`${table}.${name}`)));
  return whole ? null : { status: 'other-schema', found, known: LOCKS.map((one) => one.schema) };
}

function transaction(db, query) {
  const all = (sql, ...values) => db.prepare(sql).all(...values);
  const get = (sql, ...values) => db.prepare(sql).get(...values);
  db.exec('BEGIN');
  try {
    // The first statement takes the lock, the one wait of a read: the number is that of the very state that is read.
    const version = dataVersion(db);
    return { version, result: refusal(all) ?? { status: 'ok', value: query({ all, get, schema: get('SELECT schema FROM meta').schema }) } };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}

export function openRegistry({ dir, env } = {}) {
  const path = join(dir ?? registryDir(env), 'registry.db');
  let db = null;
  let file; // the device and inode that `db` has open
  let seen; // the connection and data_version of the last whole answer; none after a failure, so that it is asked again
  const close = () => {
    db?.close();
    db = null;
    file = undefined;
  };
  // Kept between reads, for data_version to tell of the commits of others. Another inode is another file: opened again.
  function look() {
    const stat = statSync(path, { throwIfNoEntry: false });
    const found = stat && `${stat.dev}:${stat.ino}`;
    if (found !== file) {
      close();
      if (stat) db = new DatabaseSync(path, { readOnly: true, timeout: 250 });
      file = found;
    }
    return db;
  }
  // 14 is also the answer to a file gone since its stat: looked at again. One that stays there and cannot be opened still throws.
  function connect() {
    for (let left = 10; ; left -= 1) {
      try {
        return look();
      } catch (error) {
        if (error.errcode !== 14 || left === 0) throw error;
      }
    }
  }
  function attempt(query) {
    try {
      const open = connect();
      const { version, result } = open ? transaction(open, query) : { result: { status: 'no-registry' } };
      seen = { db: open, version };
      return result;
    } catch (error) {
      const failed = failure(error);
      if (failed) return failed;
      throw error;
    }
  }
  // A living writer that rolls back can give 776 for an instant: looked at twice before it is told.
  function read(query) {
    seen = undefined;
    const result = attempt(query);
    return result.status === 'needs-recovery' ? attempt(query) : result;
  }
  function changed() {
    if (!seen) return true;
    try {
      const open = connect();
      return open !== seen.db || (open !== null && dataVersion(open) !== seen.version);
    } catch (error) {
      if (failure(error)) return true;
      throw error;
    }
  }
  return { dir: dirname(path), read, changed, close };
}
