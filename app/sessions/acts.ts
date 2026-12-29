// "Last act" of a card, in words. The names are those of the acts of jorch that a session writes, by itself or by a hook of jorch
// (`CLASSES` of src/names.mjs, where the acts of jorch alone and `listen`, `deliver` are left out).
const WORDS: Record<string, string> = {
  SessionStart: 'agent started or context renewed', UserPromptSubmit: 'prompt received', Stop: 'turn ended',
  StopFailure: 'turn ended on an error',
  Interrupt: 'turn stopped by you', PermissionRequest: 'permission or question shown', PostToolUse: 'question closed',
  claim: 'window claimed', sign: 'sign of life', handled: 'notice closed', note: 'note written',
  'gate-ask': 'go or question asked', 'gate-answer': 'question closed or go answered', decide: 'decision recorded', withdraw: 'go or question withdrawn',
  'task-start': 'task started', 'task-check': 'task check asked', 'task-checked': 'task check ended', 'task-failed': 'try of the task given up',
  'task-write': 'writing by OpenCode asked', 'task-written': 'writing by OpenCode ended',
  trial: 'trial of the work shown to you',
  integrate: 'integration asked', prepared: 'merge prepared', integrated: 'branch merged', 'merge-found': 'merge found on the trunk',
  push: 'push asked', report: 'report filed', ack: 'report acknowledged or sent back',
  request: 'request sent', answer: 'request answered', 'request-withdraw': 'request withdrawn', 'request-lapse': 'request given up',
  start: 'orchestrator started', launch: 'session launched', talk: 'talk started', frame: 'framing started', resume: 'session resumed',
  reopen: 'session reopened', close: 'session closed', abandon: 'run abandoned', handover: 'handover started',
  stopping: 'stop of the former session begun', takeover: 'job taken over', idea: 'idea written', 'idea-drop': 'idea set aside',
  repo: 'repository settings changed',
};

/** An act that the page does not know is shown as it is. */
export const actWords = (act: string): string => (Object.hasOwn(WORDS, act) ? WORDS[act] : act);
