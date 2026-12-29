// What the page Costs works out from an answer, without Angular: what the address asks, the sessions of a period and of the
// filters, the sums, the days and the order of the table.
import type { ClosedCost } from '../live/types';

export const PERIODS = ['7', '14', 'all'] as const;
export const TYPES = ['framing', 'run', 'talk', 'orchestrator'] as const;
export const COLUMNS = ['session', 'closed', 'time', 'cost'] as const;
export const ROWS = 10;
const DAY = 86_400_000;

export type Column = (typeof COLUMNS)[number];
export interface View {
  period: (typeof PERIODS)[number]; repo: string; type: string; q: string;
  sort: Column; order: 'asc' | 'desc'; all: boolean;
}

// The way in which a column sorts at the first click: names from A, the rest from the greatest.
const first = (column: Column): View['order'] => (column === 'session' ? 'asc' : 'desc');

/** What the parameters of the address ask; a value that means nothing there is as absent. */
export function viewOf(param: (name: string) => string | null): View {
  const one = <T extends string>(list: readonly T[], value: string | null, otherwise: T): T =>
    (list as readonly (string | null)[]).includes(value) ? value as T : otherwise;
  const sort = one(COLUMNS, param('sort'), 'closed');
  return {
    period: one(PERIODS, param('period'), '14'), repo: param('repo') ?? '', type: one(['', ...TYPES], param('type'), ''),
    q: param('q') ?? '', sort, order: one(['asc', 'desc'], param('order'), first(sort)), all: param('show') === 'all',
  };
}

/** The parameters of the address of a view, without the default ones. */
export function paramsOf({ period, repo, type, q, sort, order, all }: View): Record<string, string> {
  return {
    ...(period !== '14' && { period }), ...(repo && { repo }), ...(type && { type }), ...(q && { q }),
    ...(sort !== 'closed' && { sort }), ...(order !== first(sort) && { order }), ...(all && { show: 'all' }),
  };
}

/** After a click on the header of `column`: the other way for the one in use. */
export const sortedBy = (view: View, column: Column): View =>
  ({ ...view, sort: column, order: view.sort !== column ? first(column) : view.order === 'asc' ? 'desc' : 'asc' });

/** The repositories of the sessions: the choice of one is there with several. */
export const reposOf = (sessions: ClosedCost[]): string[] =>
  [...new Set(sessions.flatMap((one) => (one.repo === null ? [] : [one.repo])))].sort();

/** The view with a repository that means nothing left out: one that is not among several. */
export const viewIn = (view: View, repos: string[]): View => (repos.length > 1 && repos.includes(view.repo) ? view : { ...view, repo: '' });

/** The dollars of a session; null when unknown, whatever `whole` says. */
export const amountOf = ({ cost }: ClosedCost): number | null => (typeof cost?.usd === 'number' ? cost.usd : null);
export const atLeast = (one: ClosedCost): boolean => amountOf(one) !== null && one.cost!.whole !== true;

export interface Sum { count: number; usd: number | null; atLeast: boolean }
/** The known amounts added, unrounded; `usd` is null when there is none. */
export function sum(sessions: ClosedCost[]): Sum {
  const known = sessions.map(amountOf).filter((usd) => usd !== null);
  return { count: sessions.length, usd: known.length ? known.reduce((all, usd) => all + usd, 0) : null, atLeast: sessions.some(atLeast) };
}

/** An amount as written: two decimals in the table; a total or a bar has none from 10 $. */
export function money(usd: number, total = false, partial = false): string {
  return `${partial ? 'at least ' : ''}${usd.toFixed(total && usd >= 10 ? 0 : 2)} $`;
}

// The midnight of the day of `at`, `days` later, in the time zone of the browser: a day is not always 24 hours.
function day(at: number, days = 0): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}
const monday = (at: number) => day(at, -((new Date(at).getDay() + 6) % 7));

/** The sessions of the period and of the filters. `holds`: that of the filter of Ideas. */
export function selected(sessions: ClosedCost[], view: View, now: number, holds: (filter: string, ...texts: string[]) => boolean): ClosedCost[] {
  // Today and the days before it.
  const from = view.period === 'all' ? null : day(now, 1 - Number(view.period));
  return sessions.filter((one) => (from === null || (one.closedAt !== null && one.closedAt >= from))
    && (!view.repo || one.repo === view.repo) && (!view.type || one.type === view.type) && holds(view.q, one.name, one.address));
}

export interface Bar extends Sum { from: number }
/**
 * One bar for each day of the period, up to today. All has one for each week, from Monday, once the first closure of all the
 * `sessions`, whatever the filters, is more than 31 days old; before that, one for each day from it.
 */
export function bars(sessions: ClosedCost[], shown: ClosedCost[], period: View['period'], now: number): { weekly: boolean; list: Bar[] } {
  const closures = sessions.flatMap((one) => (one.closedAt === null ? [] : [one.closedAt]));
  const oldest = closures.reduce((least, at) => Math.min(least, at), Infinity);
  const weekly = period === 'all' && now - oldest > 31 * DAY;
  const step = weekly ? 7 : 1;
  let from = period !== 'all' ? day(now, 1 - Number(period)) : weekly ? monday(oldest) : day(Math.min(oldest, now));
  const list: Bar[] = [];
  for (; (period !== 'all' || closures.length) && from <= now; from = day(from, step)) {
    const end = day(from, step);
    list.push({ from, ...sum(shown.filter((one) => one.closedAt !== null && one.closedAt >= from && one.closedAt < end)) });
  }
  return { weekly, list };
}

const VALUE: Record<Column, (one: ClosedCost) => string | number | null> = {
  session: (one) => one.name, closed: (one) => one.closedAt, time: (one) => one.minutes, cost: amountOf,
};
/** In the order of the view; an unknown value is last both ways; equal ones keep the order of the answer, the last closed first. */
export function sorted(sessions: ClosedCost[], { sort, order }: View): ClosedCost[] {
  const value = VALUE[sort];
  const way = order === 'asc' ? 1 : -1;
  return [...sessions].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return way * (typeof x === 'string' ? x.localeCompare(y as string, 'en', { numeric: true }) : x - (y as number));
  });
}
