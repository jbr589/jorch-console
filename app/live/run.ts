// What the page of a run makes of its detail: the texts of the registry, read when they have the shape of docs/live-views.md
// and `null` when they have not, for the page to show them as they are; and the time between its steps.
import type { RunDetail } from './types';

export interface Result { commit: string; green: boolean; why: string | null }
// `criterion`: that of the plan was run on the merge too, since others had landed beside the branch.
// `suite`: the whole suite of the repository was run on the merge.
export interface Tests { files: string[]; ran: number; criterion?: true; suite?: true }
// The numbers of findings, together or not at all, and `gate`: the yes by which the serious ones were delivered. From jorch 0.3.0.
export interface Review { file: string; verdict: string; critical?: number; major?: number; minor?: number; gate?: string }
// `untried`: the human had not tried the work.
// `undone`: the files where the merge takes out what others had landed, or `unknown` when jorch could not compare.
export type Evidence =
  | { review: Review; tests: Tests | null; accepted?: string; undone?: string[]; untried?: true }
  | { code: string; reason: string };

const isText = (value: unknown): value is string => typeof value === 'string';
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** A member that the page would not show makes another shape: nothing is left out in silence. */
const has = (value: unknown, ...names: string[]): value is Record<string, unknown> =>
  isObject(value) && Object.keys(value).every((name) => names.includes(name));
const isGate = (value: unknown): value is string => isText(value) && /^G[1-9]\d*$/.test(value);
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return undefined;
  }
}

export function readResults(text: string): Result[] | null {
  const value = parse(text);
  if (!isObject(value)) return null;
  const results = Object.entries(value).map(([commit, one]) => {
    if (has(one, 'green') && one['green'] === true) return { commit, green: true, why: null };
    return has(one, 'green', 'why') && one['green'] === false && isText(one['why']) ? { commit, green: false, why: one['why'] } : null;
  });
  return results.every((one) => one !== null) ? results : null;
}

/** A talk or a framing has no tests, nor has a merge that is still being prepared. `accepted`: the gate of the yes, if the plan asks one. */
export function readEvidence(text: string | null): Evidence | null {
  const value = parse(text);
  if (has(value, 'code', 'reason')) {
    const { code, reason } = value;
    return isText(code) && isText(reason) ? { code, reason } : null;
  }
  if (!has(value, 'review', 'tests', 'accepted', 'undone', 'untried')) return null;
  const { review, tests = null, accepted, undone, untried } = value;
  if (untried !== undefined && untried !== true) return null;
  if (undone !== undefined && !(isTexts(undone) && undone.length)) return null;
  if (accepted !== undefined && !isGate(accepted)) return null;
  if (!has(review, 'file', 'verdict', 'critical', 'major', 'minor', 'gate') || !isText(review['file']) || !isText(review['verdict'])) {
    return null;
  }
  const counts = [review['critical'], review['major'], review['minor']];
  if (counts.some((count) => count !== undefined) && !counts.every(isCount)) return null;
  if (review['gate'] !== undefined && !isGate(review['gate'])) return null;
  if (tests !== null && !(has(tests, 'files', 'ran', 'criterion', 'suite') && isTexts(tests['files']) && typeof tests['ran'] === 'number'
    && [tests['criterion'], tests['suite']].every((one) => one === undefined || one === true))) return null;
  return {
    review: review as unknown as Review, tests: tests as Tests | null,
    ...(accepted !== undefined && { accepted }), ...(undone !== undefined && { undone: undone as string[] }),
    ...(untried === true && { untried }),
  };
}

export function readFields(text: string): [label: string, text: string][] | null {
  const value = parse(text);
  return isObject(value) && Object.values(value).every(isText) ? Object.entries(value) as [string, string][] : null;
}

export function readAnomalies(text: string | null): string[] | null {
  if (text === null) return [];
  const value = parse(text);
  return isTexts(value) ? value : null;
}

/** A report among those of a run, whose sessions each count their versions from 1. */
export const reportKey = ({ session, version }: { session: string; version: number }) => `report ${session} ${version}`;

/** For each step that has a time, but the first of them: how long after the one above that has one; less than 0 when before. */
export function sinceStepAbove(run: RunDetail): Record<string, number> {
  const steps: [key: string, at: number | null][] = [
    ['go', run.go?.at ?? null], ['launch', run.launchedAt], ['task', run.task.at],
    ...run.gates.map((gate): [string, number | null] => [gate.gate, gate.at]),
    ...run.integrations.map((one, index): [string, number | null] => [`integration ${index}`, one.at]),
    ...run.reports.map((one): [string, number | null] => [reportKey(one), one.at]),
    ['closure', run.closedAt],
  ];
  const since: Record<string, number> = {};
  let above: number | null = null;
  for (const [key, at] of steps) {
    if (at === null) continue;
    if (above !== null) since[key] = at - above;
    above = at;
  }
  return since;
}
