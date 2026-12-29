// The reads of the terminal console, in a thread of their own: a read holds its thread, up to 250 ms for SQLite and 3 seconds
// for a git that does not answer, and no key may wait for it. The rhythm and the statuses are those of the server.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readOverview } from './overview.mjs';
import { openRegistry } from './registry.mjs';

/**
 * The reads of `registry`, `post` being given what is to be shown: `look` reads, `tick`, called every second, reads when the
 * registry has changed, and every 5 seconds in any case. `message` is what was last shown, by the thread before this one.
 */
export function makeFeed({ registry, post, read = readOverview, clock = Date.now, message = null }) {
  let held = message ?? { status: 'live', readAt: null, schema: null, overview: null };
  let beat = 0;
  const say = (next) => {
    held = { ...next, ...(next.status === 'no-registry' && { folder: registry.dir }) };
    post(held);
  };
  const fail = (error) => say({ ...held, status: 'unreadable', schema: null, error: String(error?.message ?? error) });

  function look() {
    try {
      const { status, value, found, known } = read(registry);
      // A busy registry tells nothing: what was known stays. Said once a `live` is too old to be believed, or never was read.
      if (status === 'busy') {
        if (held.status === 'live' && clock() - held.readAt >= 15_000) say({ ...held, status });
        // What was shown still holds, and says that the read goes on.
        else if (held.readAt) post(held);
        return;
      }
      if (status === 'needs-recovery') say({ ...held, status, schema: null });
      else if (status !== 'ok') {
        say({ status, readAt: held.readAt, schema: status === 'other-schema' ? { found, known } : null, overview: null });
      } else say({ status: 'live', readAt: clock(), schema: null, overview: value });
    } catch (error) {
      fail(error);
    }
  }

  function tick() {
    beat += 1;
    try {
      // A death changes no file: the processes are looked at again every 5 seconds.
      if (beat % 5 !== 0 && !registry.changed()) return;
    } catch (error) {
      fail(error);
      return;
    }
    look();
  }

  return { look, tick };
}

// As the thread of the console: it reads until it is told to stop, then closes the registry and says so.
if (!isMainThread && workerData?.reads) {
  const registry = openRegistry();
  const feed = makeFeed({ registry, message: workerData.message, post: (message) => parentPort.postMessage({ message }) });
  feed.look();
  const timer = setInterval(feed.tick, 1000);
  parentPort.once('message', () => {
    clearInterval(timer);
    registry.close();
    parentPort.postMessage({ closed: true });
    parentPort.close();
  });
}
