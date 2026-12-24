// What the page of a run makes of its detail: the texts of the registry, read when they have the shape of docs/live-views.md
// and `null` when they have not, for the page to show them as they are; and the time between its steps.
import type { RunDetail } from './types';

export interface Result { commit: string; green: boolean; why: string | null }
export type Evidence =
  | { review: { file: string; verdict: string }; tests: { files: string[]; ran: number } | null }
  | { code: string; reason: string };

const isText = (value: unknown): value is string => typeof value === 'string';
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** A member that the page would not show makes another shape: nothing is left out in silence. */
const has = (value: unknown, ...names: string[]): value is Record<string, unknown> =>
  isObject(value) && Object.keys(value).every((name) => names.includes(name));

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

/** A talk or a framing has no tests, nor has a merge that is still being prepared. */
export function readEvidence(text: string | null): Evidence | null {
  const value = parse(text);
  if (has(value, 'code', 'reason')) {
    const { code, reason } = value;
    return isText(code) && isText(reason) ? { code, reason } : null;
  }
  if (!has(value, 'review', 'tests')) return null;
  const { review, tests = null } = value;
  if (!has(review, 'file', 'verdict') || !isText(review['file']) || !isText(review['verdict'])) return null;
  if (tests !== null && !(has(tests, 'files', 'ran') && isTexts(tests['files']) && typeof tests['ran'] === 'number')) return null;
  return { review: review as { file: string; verdict: string }, tests: tests as { files: string[]; ran: number } | null };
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
