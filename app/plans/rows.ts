// The row of a plan on Plans, for the page itself and for the links that lead to it.
import type { PlanRow } from '../live/types';

// Two repositories may have a plan of one name.
export const rowKey = (plan: PlanRow) => `${plan.repo}\n${plan.name}`;

/**
 * The row of the plan `name` of the session `address`. With a schema before 6 two rows may have one name: it is then the one
 * whose last run is this session, else none is told.
 */
export function rowOf(plans: PlanRow[], name: string, address: string): PlanRow | undefined {
  const named = plans.filter((plan) => plan.name === name);
  return named.find((plan) => plan.run?.address === address) ?? (named.length === 1 ? named[0] : undefined);
}
