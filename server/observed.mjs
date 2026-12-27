// The states that the registry does not store, worked out as jorch does (`observedState`, `isAlive`, `holds` and `asks`).
import { readFileSync } from 'node:fs';

// `session` is its row; `asked`, whether a gate of it waits for its answer (one that has it does not, though jorch says
// `waiting` until it has judged it); `alive`, whether the process of a text lives; `now`, in milliseconds.
export function observedState(session, { asked, alive, now }) {
  const holds = () => alive(session.holder) && now < session.deadline;
  if (session.state === 'launched') return holds() ? null : 'failed-start';
  if (session.state !== 'active' && session.state !== 'reported') return null;
  // A reservation still there is a start never reported: it alone counts, even if the silent harness lives.
  if (!(session.holder ? holds() : alive(session.process))) return 'interrupted';
  return asked || session.dialog ? 'waiting' : null;
}

// `known` is a process as the registry keeps it: {pid, starttime, boot_id}, or null.
export function isAlive(known) {
  if (known === null) return false;
  const { pid, starttime, boot_id: boot } = JSON.parse(known);
  let stat;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return false;
    throw error; // not knowing is not the same as dead
  }
  // The command name, in brackets, may itself hold spaces and brackets: the fields start after the last one.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return !'ZXx'.includes(fields[0]) && Number(fields[19]) === starttime
    && readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() === boot;
}

// Without a sign of life for so long, a turn is not believed to go on: SILENCE_DELAY of jorch.
const SILENCE = 2 * 60 * 60_000;

/**
 * What a session does, from its row and its `observed` state: `works`, whether it works; `silent`, whether it says a turn that
 * does not run, as `turnRuns` in src/hold.mjs of jorch; `state`, the one that the pages show. `alive` and `now` as above.
 */
export function doing({ state, observed, process, turn, turn_at: at, dialog, background }, { alive, now }) {
  // The end of a turn can be lost, and a dead harness records none. One that waits for the human gives no sign of life.
  const runs = turn === 1 && alive(process) && (Boolean(dialog) || (at !== null && now < at + SILENCE));
  const silent = turn === 1 && !runs;
  let tasks = null;
  try {
    const list = JSON.parse(background);
    if (Array.isArray(list)) tasks = list.length;
  } catch {
    // unknown
  }
  const works = !observed && (state === 'active' || state === 'reported') && (runs || tasks > 0);
  if (works || observed || state !== 'active') return { works, silent, state: observed ?? state };
  return { works, silent, state: silent ? 'silent' : turn === 0 && tasks === 0 ? 'at-rest' : 'turn-unknown' };
}
