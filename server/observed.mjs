// The states that the registry does not store, worked out as jorch does (`observedState`, `isAlive`, `holds` and `asks`).
import { readFileSync } from 'node:fs';

// `session` is its row; `asked`, whether a gate of it is asked; `alive`, whether the process of a text lives; `now`, in milliseconds.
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
