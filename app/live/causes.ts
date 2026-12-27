// Why a session is stuck, as Sessions and Plans both say it: the same sign and the same word.
import { markOf } from '../concepts/marks';
import type { Stuck } from './types';

const CAUSES: Record<Stuck['cause'], readonly [key: string, word: string]> = {
  'failed-start': ['cause.failed-start', 'Start failed'],
  interrupted: ['session.interrupted', 'Interrupted'],
  decision: ['cause.decision', 'Decision to apply'],
  'failed-twice': ['cause.failed-twice', 'Failed twice'],
  blocked: ['verdict.blocked', 'Report blocked'],
  question: ['verdict.question', 'Report question'],
};

/** The pill of a cause; one that the page does not know is shown as it is. */
export function causeMark(cause: Stuck['cause']) {
  const [key, word] = CAUSES[cause] ?? [cause, cause];
  const [glyph, tone] = markOf(key, word);
  return [glyph, tone, word] as const;
}
