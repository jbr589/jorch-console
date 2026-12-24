import type { Handover, Party, Payer } from './types';

/** How a page names a session, or the orchestrator; with `plan`, the plan of its last run too. */
export function partyName({ address, name, plan }: Party, withPlan = false): string {
  if (address === null) return 'the orchestrator';
  return `${address} ${name ?? 'unknown'}${withPlan && plan !== null ? ` (plan ${plan})` : ''}`;
}

/** What a page says of the session `address` that is to be relieved, or is to relieve another one. */
export function handoverSaying(address: string, { role, other, goesOn }: Handover): string {
  if (role === 'outgoing') {
    return goesOn ? `Handover in progress: ${other} is to relieve ${address}, which keeps its job until then.`
      : `The handover to ${other} cannot be made any more: jorch gives it up by itself.`;
  }
  return goesOn ? `Handover in progress: ${address} is to relieve ${other}, and has no right until then.`
    : `${address} will not relieve ${other}: jorch ends it by itself. If it stays here, jorch status says why.`;
}

/** Who pays a session. jorch cannot tell a subscription from a key that Claude Code is set up with. */
export const PAYERS: Record<Payer, string> = { key: 'API key', claude: 'Claude Code account' };
