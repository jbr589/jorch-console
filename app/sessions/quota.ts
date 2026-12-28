// The lines of the Claude quota under Working, in the words of `jorch eta`. A share is what is used, never what is left.
import type { Quota } from '../live/types';

const NOT_READ = 'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update';
const percent = (used: number) => `${Math.round(used)}%`;

function week({ problem, read, week, reset, stale }: Quota, at: (time: number) => string): string {
  if (problem) return `Claude quota: unknown: ${problem}`;
  if (read === null) return NOT_READ;
  const line = (text: string) => `Claude quota, read at ${at(read)}: ${text}`;
  if (reset !== null) return line(`the week was reset at ${at(reset)}, and nothing of it was read since`);
  if (!week) return line('the week not read yet');
  const { used, resets, today } = week;
  const points = today === null ? '' : `, ${today} point${today === 1 ? '' : 's'} of it today`;
  const since = stale ? '; not read since, and sessions have worked since' : '';
  return line(`${percent(used)} of the week used${points}; reset ${at(resets)}${since}`);
}

function ceiling({ off, wrong, share, set, passed, yes, no }: Quota['ceiling']): string {
  if (off) return `No ceiling: ${off === 'key' ? 'an API key pays for the sessions' : '"quota" is "none" in config.json'}`;
  const wait = no ? `; you said to wait until tomorrow (${no})` : '';
  if (wrong) return `No ceiling is applied: ${wrong}${wait}`;
  // The one that the human has set is shown as they gave it, not rounded.
  let text = share === null ? "Today's ceiling: unknown" : `Today's ceiling: ${set ? `${share}%` : percent(share)}`;
  if (set) text = share === 100 ? `No ceiling today, as you set (${set})` : `${text}, as you set (${set})`;
  if (passed) text += ', passed';
  if (yes) return `${text}; you said to go on until midnight (${yes})`;
  if (wait) return `${text}${wait}`;
  return passed ? `${text}: the orchestrator asks you before a launch` : text;
}

function fiveHours({ five }: Quota, at: (time: number) => string): string[] {
  if (!five) return [];
  return [five.past ? `5 hours: reset at ${at(five.resets)}, and not read since` : `5 hours: ${percent(five.used)} used; reset ${at(five.resets)}`];
}

/** Without an overview, nothing of it is known. `at` writes a time. */
export const quotaLines = (quota: Quota | undefined, at: (time: number) => string): string[] =>
  quota ? [week(quota, at), ceiling(quota.ceiling), ...fiveHours(quota, at)] : ['Claude quota: unknown'];
