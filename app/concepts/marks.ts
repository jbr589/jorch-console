// The sign and the tone of each state, by `<concept>.<anchor of the state>`; the word shown is the one of the page.
// Within a concept no two states share a sign, and the shapes are far apart: `◐ ◔ ◷` look alike at 13 px, as do `○ ⊘`.
import type { Tone } from '../ui/state-pill';

export const MARKS: Record<string, readonly [glyph: string, tone: Tone]> = {
  'session.launched': ['↑', 'idle'],
  'session.active': ['▶', 'working'],
  'session.reported': ['≡', 'awaiting-close'],
  'session.relieved': ['⇄', 'closed'],
  'session.closed': ['⊘', 'closed'],
  'session.waiting': ['◆', 'blocked'],
  'session.interrupted': ['■', 'stopped'],

  'plan.draft': ['✎', 'idle'],
  'plan.ready': ['★', 'awaiting-close'],
  'plan.no-go': ['⊘', 'stopped'],
  'plan.queued': ['≡', 'awaiting-ci'],
  'plan.running': ['▶', 'working'],
  'plan.done': ['✓', 'done'],
  'plan.abandoned': ['✕', 'closed'],

  'task.todo': ['○', 'idle'],
  'task.running': ['▶', 'working'],
  'task.done': ['✓', 'done'],
  'task.failed': ['✕', 'failed'],

  'gate.asked': ['?', 'blocked'],
  'gate.decided': ['✓', 'done'],
  'gate.lapsed': ['⊘', 'closed'],

  'integration.requested': ['◇', 'idle'],
  'integration.refused': ['✕', 'failed'],
  'integration.prepared': ['◐', 'awaiting-ci'],
  'integration.integrated': ['✓', 'done'],
  'integration.pushed': ['↑', 'done'],
  'integration.reverted': ['↶', 'stopped'],

  'orchestrator.active': ['▶', 'working'],
  'orchestrator.handing-over': ['◐', 'awaiting-ci'],
  'orchestrator.relieved': ['⇄', 'closed'],
  'orchestrator.closed': ['⊘', 'closed'],

  'idea.open': ['○', 'idle'],
  'idea.framed': ['▣', 'done'],
  'idea.abandoned': ['✕', 'closed'],

  'message.open': ['◆', 'blocked'],
  'message.answered': ['✓', 'done'],
  'message.withdrawn': ['✕', 'closed'],
  'message.lapsed': ['⊘', 'closed'],

  'instruction.active': ['■', 'stopped'],
  'instruction.lifted': ['↶', 'closed'],
  'instruction.expired': ['⊘', 'closed'],
};

// The signs of the live views, with their word, which no concept page gives: by `<group>.<value>`, as in docs/live-views.md.
// A stuck session that is interrupted has the sign of `session.interrupted` above.
export const LIVE_MARKS: Record<string, readonly [glyph: string, tone: Tone, word: string]> = {
  'connection.connecting': ['…', 'idle', 'Connecting'],
  'connection.live': ['●', 'working', 'Live'],
  'connection.disconnected': ['✕', 'failed', 'Disconnected'],
  'connection.needs-recovery': ['↻', 'blocked', 'Needs recovery'],
  'connection.no-registry': ['○', 'idle', 'No registry'],
  'connection.other-schema': ['≠', 'blocked', 'Other schema'],
  'connection.unreadable': ['▲', 'failed', 'Unreadable registry'],
  'connection.busy': ['⊠', 'blocked', 'Registry busy'],
  'connection.out-of-date': ['«', 'blocked', 'Page out of date'],

  // A dead session that another one is about to relieve: the sign of `orchestrator.handing-over` above.
  'session.handing-over': ['◐', 'awaiting-ci', 'Handover in progress'],

  // Of an `active` session that is not known to work.
  'session.at-rest': ['‖', 'idle', 'At rest'],
  'session.silent': ['~', 'stopped', 'Silent'],
  'session.turn-unknown': ['?', 'unknown', 'Unknown'],

  // A go or a closure asked without a question on screen: it waits for nobody.
  'gate.announced': ['◇', 'idle', 'announced'],

  'group.waiting': ['◆', 'blocked', 'for you'],
  'group.stuck': ['!!', 'failed', 'stuck'],
  'group.working': ['▶', 'working', 'working'],
  'group.at-rest': ['‖', 'idle', 'at rest'],
  'group.queue': ['≡', 'awaiting-ci', 'queued'],

  'cause.failed-start': ['!', 'failed', 'Start failed'],
  'cause.failed-twice': ['!!', 'failed', 'Failed twice'],
  'cause.decision': ['⇢', 'awaiting-close', 'Decision to apply'],

  // Of a run whose plan asks the yes of the human before its merge. Neither is a failure.
  'run.waits-for-yes': ['◆', 'blocked', 'Waits for your yes, not merged'],
  'run.not-accepted': ['○', 'idle', 'Not merged: your yes was missing'],

  'verdict.done': ['✓', 'done', 'done'],
  'verdict.blocked': ['▲', 'blocked', 'blocked'],
  'verdict.question': ['?', 'blocked', 'question'],

  'closed.open-points': ['▲', 'blocked', 'open points'],

  'queue.human': ['◆', 'blocked', 'Waits for you'],
  'queue.prerequisite': ['…', 'idle', 'Waits for a plan'],
  'queue.no-slot': ['≡', 'awaiting-ci', 'No free slot'],
  'queue.instruction': ['■', 'stopped', 'Held by an instruction'],
  'queue.over-quota': ['◷', 'idle', 'Waits for tomorrow'],
  'queue.start': ['↑', 'working', 'Can start'],

  'wait.unacknowledged': ['!', 'blocked', 'Not acknowledged'],
  'wait.handover': ['⇄', 'blocked', 'Handover given up'],

  'request.overdue': ['!', 'failed', 'Overdue'],
};

/** The pill of a word of the registry, by its key in one of the lists above; a word outside them is shown as it is, as unknown. */
export function markOf(key: string, word: string): readonly [glyph: string, tone: Tone, word: string] {
  const live = LIVE_MARKS[key];
  if (live) return live;
  const [glyph, tone] = MARKS[key] ?? ['?', 'unknown'];
  return [glyph, tone, word];
}
