// The share of the Claude quota that is used and the ceiling of the day: `usage.json` in the state folder and the answers of the
// human, read as `src/quota.mjs` and `src/ceiling.mjs` of jorch do. Nothing is written.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readConfig } from './queue.mjs';

const HOUR = 60 * 60_000;
// The midnight that begins the day of `at`, or `days` days later, on the clock of the machine: a day may have 23 or 25 hours.
export function midnight(at, days = 0) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}
// The day of `at`, as the target of a question about the ceiling begins.
export function dayKey(at) {
  const date = new Date(at);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const isTime = (value) => Number.isInteger(value) && !Number.isNaN(new Date(value).getTime());
const isShare = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
const isWindow = (kind, window) => isTime(window?.at) && isShare(window.used) && isTime(window.resets) && (kind === 'five_hour'
  || isTime(window.start?.at) && isShare(window.start.used) && (window.reset === undefined || isTime(window.reset)));

// The windows of the file, none without one, or why it cannot be used.
function readUsage(dir) {
  const file = join(dir, 'usage.json');
  let text;
  try {
    // Before the reading: a FIFO would hang it.
    if (!statSync(file).isFile()) return { problem: 'usage.json is not a file' };
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return error.code === 'ENOENT' ? {} : { problem: `usage.json cannot be read (${error.code})` };
  }
  let found;
  try {
    found = JSON.parse(text);
  } catch {
    return { problem: 'usage.json is not JSON' };
  }
  const held = ['five_hour', 'seven_day'].filter((kind) => found?.[kind] !== undefined);
  return held.length && held.every((kind) => isWindow(kind, found[kind])) ? found : { problem: 'usage.json does not hold a reading' };
}

// What was used when the day of `now` began, none once the week is reset, and the last time when the week went back to 0.
function dayStart({ used, resets, start, reset }, now) {
  if (resets <= now) return { reset: resets };
  return { reset, start: start.at >= midnight(now) ? start : { at: midnight(now), used } };
}

// The computed ceiling of the day, unless what it is computed from is unknown. `worked`: when a session without a key last
// ended a turn that counts: more than one hour after the reading, the reading is out of date.
function computed(week, worked, now) {
  if (!week) return {};
  const { start, reset } = dayStart(week, now);
  if (!start) return { reset };
  const end = Math.min(midnight(now, 1), week.resets);
  if (!(start.at < end)) return { start, reset };
  const stale = worked > week.at + HOUR;
  // To the millionth: a share that is exactly the ceiling must not pass under it by the error of a division.
  const ceiling = Math.round((start.used + ((100 - start.used) * (end - start.at)) / (week.resets - start.at)) * 1e6) / 1e6;
  // Read on a former day and worked since, what was used when this day began is not known either.
  return { start, reset, stale, ...(!(stale && week.at < midnight(now)) && { ceiling }) };
}

// Whether an answer of the gate has the act `act`: jorch alone words them, and a choice of a session has none.
export function hasAct({ options }, act) {
  try {
    return JSON.parse(options).some((one) => one[1] === act);
  } catch {
    return false;
  }
}

// The correction and the answer of today that hold, of `gates`, those decided about today, the last one first.
function answers(gates, { reset }, now) {
  const last = gates.find((gate) => hasAct(gate, 'set'));
  const to = Number(last?.target.split(' ')[1]);
  const holds = last?.decision === 'set' && isShare(to) && !(reset > Math.max(last.decided_at, midnight(now)));
  const set = holds ? { ...last, to } : undefined;
  let answer = gates.find((gate) => hasAct(gate, 'over'));
  // A correction decided after it takes its place; a wait is also over once the week is reset.
  if (answer && set && (answer.decided_at - set.decided_at || answer.id - set.id) < 0) answer = undefined;
  if (answer?.decision === 'wait' && reset > answer.decided_at) answer = undefined;
  return { set, yes: answer?.decision === 'over' ? answer : undefined, no: answer?.decision === 'wait' ? answer : undefined };
}

// Why there is no ceiling at all, or what is wrong with its setting.
function setting(dir, keyed) {
  if (keyed) return { off: 'key' };
  const { config, problem } = readConfig(join(dir, 'config.json'));
  if (problem) return { wrong: `config.json: ${problem}` };
  if (config.quota === 'none') return { off: 'none' };
  return config.quota === undefined ? {}
    : { wrong: `"quota" in config.json must be "none" or absent, not ${JSON.stringify(config.quota)}` };
}

/**
 * From the folder of the registry and what was read there: `gates`, those decided about the ceiling of today, the last one
 * first; `worked`, as above; `keyed`, whether an API key pays for the new sessions. `quota` is what a page says; `held`,
 * whether the ceiling or a wait holds the launches; `declined`, the gate of that wait.
 */
export function readQuota(dir, { gates, worked, keyed }, now) {
  const { problem = null, five_hour: five, seven_day: week } = readUsage(dir);
  const day = computed(week, worked, now);
  const { off = null, wrong = null } = setting(dir, keyed);
  const { set, yes, no } = off ? {} : answers(gates, day, now);
  const share = off || wrong ? null : (set?.to ?? day.ceiling ?? null);
  // Set to 100, there is no ceiling: not even with the whole week used.
  const passed = share !== null && day.ceiling !== undefined && !day.stale && week.used >= share && set?.to !== 100;
  const gate = (one) => (one ? `G${one.id}` : null);
  const past = week && !day.start;
  const quota = {
    problem, read: (week ?? five)?.at ?? null,
    week: week && !past ? {
      used: week.used, resets: week.resets,
      // Read on a former day and worked since, what was used today is not known.
      today: day.stale && week.at < midnight(now) ? null : Math.max(0, Math.round(week.used - day.start.used)),
    } : null,
    reset: past ? week.resets : null, stale: Boolean(day.stale),
    five: five ? { used: five.used, resets: five.resets, past: five.resets <= now } : null,
    ceiling: { off, wrong, share, set: gate(set), passed, yes: gate(yes), no: gate(no) },
  };
  return { quota, held: Boolean(no) || (passed && !yes), declined: gate(no) };
}
