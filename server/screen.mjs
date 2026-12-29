// The screen of the terminal console: from the last message of the reads, a choice, a size and a time to lines of text, from the
// bytes of the keyboard to keys and events of the mouse, and from these to what they ask. Pure: no registry, no process, no clock
// of its own.
import { markOf } from '../app/concepts/marks.ts';
import { handoverSaying, partyName } from '../app/live/party.ts';
import { duration, time } from '../app/live/time.ts';

export const MIN_COLS = 60;
export const MIN_ROWS = 20;
// A message comes every 5 seconds, later when git makes the read wait: after this long, the reads do not answer.
const SILENT = 20_000;
const RESET = '\x1b[0m';
// The 16 colours of the terminal only, so that a light theme stays readable. A tone without one keeps the colour of the text.
const TONES = { blocked: 33, failed: 31, working: 32, done: 32, stopped: 35, 'awaiting-close': 36, 'awaiting-ci': 34 };

// --- Texts ---------------------------------------------------------------------------------------------------------------

// What could drive the terminal or hide text: controls, format characters, such as the marks of direction and those of no
// width, lone halves, separators of lines and paragraphs. The joiner and the selectors of an emoji are kept where they are one.
const UNSAFE = /(?<=\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]?)\u200D(?=\p{Extended_Pictographic})|(?<=\S)[\uFE0E\uFE0F]|([\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}])/gu;

/** The paragraphs of a text of the registry, each safe to draw. */
export const paragraphs = (text) => String(text ?? '').replaceAll('\r\n', '\n').split('\n')
  .map((line) => line.replaceAll('\t', ' ').replace(UNSAFE, (kept, unsafe) => (unsafe ? '\uFFFD' : kept)));
/** A text on one line: a new line is a space. */
export const clean = (text) => paragraphs(text).join(' ');

const segmenter = new Intl.Segmenter();
const WIDE = /^[\p{Emoji_Presentation}\u1100-\u115F\u2329\u232A\u2E80-\u303E\u3041-\u33FF\u3400-\u9FFF\uA000-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18D7F}\u{1AFF0}-\u{1B2FF}\u{1F200}-\u{1F2FF}\u{20000}-\u{3FFFD}]/u;
const NOTHING = /[\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}]/u;

// The columns of one grapheme, never fewer than a terminal takes: one that does not join an emoji sequence shows each part.
function graphemeWidth(grapheme) {
  let width = 0;
  for (const point of grapheme) {
    // The selector of an emoji widens the narrow character before it.
    if (point === '\uFE0F') width += width === 1 ? 1 : 0;
    else if (!NOTHING.test(point)) width += WIDE.test(point) ? 2 : 1;
  }
  return width;
}

const graphemes = (text) => Array.from(segmenter.segment(text), ({ segment }) => [segment, graphemeWidth(segment)]);
export const widthOf = (text) => graphemes(text).reduce((sum, [, width]) => sum + width, 0);

/** `text` in `width` columns at most, cut with `…`. */
export function cut(text, width) {
  if (widthOf(text) <= width) return text;
  if (width < 1) return '';
  let out = '';
  let used = 1;
  for (const [grapheme, columns] of graphemes(text)) {
    if (used + columns > width) break;
    out += grapheme;
    used += columns;
  }
  return `${out}…`;
}

const pad = (text, width) => text + ' '.repeat(Math.max(0, width - widthOf(text)));

// The rows that a terminal of `cols` columns takes to write `text` in one go: what does not fit in a row goes to the next one.
function screenRows(text, cols) {
  const rows = [''];
  let used = 0;
  for (const [grapheme, columns] of graphemes(text)) {
    if (used + columns > cols) {
      rows.push('');
      used = 0;
    }
    rows[rows.length - 1] += grapheme;
    used += columns;
  }
  return rows;
}

/** `text` on as many lines as it takes, cut after a space where there is one. No character is lost, spaces included. */
export function wrap(text, width) {
  const lines = [];
  let line = '';
  let used = 0;
  const flush = () => {
    lines.push(line);
    line = '';
    used = 0;
  };
  for (const word of text.match(/[^ ]* +|[^ ]+/g) ?? []) {
    const columns = widthOf(word);
    // The spaces at the end of a line are not seen, and may pass its end.
    if (used && used + widthOf(word.trimEnd()) > width) flush();
    if (used + widthOf(word.trimEnd()) <= width) {
      line += word;
      used += columns;
      continue;
    }
    for (const [grapheme, one] of graphemes(word)) {
      if (used + one > width) flush();
      line += grapheme;
      used += one;
    }
  }
  if (line || !lines.length) flush();
  return lines.map((one) => (widthOf(one) > width ? one.trimEnd() : one));
}

// --- Keys and mouse ------------------------------------------------------------------------------------------------------

// An event of the mouse in the old form, `ESC [ M` and three characters, that a terminal without the SGR form sends; then the
// start of one; then an escape sequence that is whole (CSI, then SS3), one that may still go on, or one character.
const KEY = /\x1b\[M[^]{3}|(\x1b\[M[^]{0,2}$)|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[@-~]|(\x1b(?:\[[0-?]*[ -/]*|O)?$)|\x1b|[^]/gu;
// An event of the mouse in the SGR form: button, column and line, then `M` when pressed and `m` when released.
const MOUSE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/;
const LETTERS = { q: 'quit', '\x03': 'quit', k: 'up', j: 'down', m: 'mouse', d: 'scroll-down', u: 'scroll-up', '\r': 'enter', '\n': 'enter' };

/**
 * The keys of a chunk, after `pending`, the start of a sequence that the chunk before has cut. An event of the mouse is in its
 * place among them, as `{ button, y, up }`, `y` the line of the screen from 0. Those of the old form are dropped.
 */
export function keysIn(pending, chunk) {
  const keys = [];
  for (const [key, oldForm, rest] of (pending + chunk).matchAll(KEY)) {
    if (oldForm !== undefined || rest !== undefined) return { keys, pending: oldForm ?? rest };
    const mouse = MOUSE.exec(key);
    if (mouse) keys.push({ button: Number(mouse[1]), y: Number(mouse[3]) - 1, up: mouse[4] === 'm' });
    else if (Object.hasOwn(LETTERS, key)) keys.push(LETTERS[key]);
    else if (/^\x1b(\[[\d;]*|O)A$/.test(key)) keys.push('up');
    else if (/^\x1b(\[[\d;]*|O)B$/.test(key)) keys.push('down');
    else if (key === '\x1bOM') keys.push('enter');
  }
  return { keys, pending: '' };
}

// Two clicks, or two steps of the wheel, that follow one another by less than this are one gesture.
const QUICK = 500;
const MODIFIERS = 4 | 8 | 16;
const LEFT = 0;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;

/**
 * What an event of the mouse asks, at `now`. `at` is what each line of the screen as last drawn holds, `list` the entries,
 * `choice` the chosen one, and `state` what the former events have left: give it back to the next one. `act` is, when there is
 * one, `{ choose: choice }`, `{ open: choice }`, which does what Enter does on it, or `{ step: -1 or 1, on: 'lists' or 'detail' }`.
 */
export function mouseIn(state, { button, y, up }, { at, list, choice }, now) {
  const wheel = button & ~MODIFIERS;
  if (wheel === WHEEL_UP || wheel === WHEEL_DOWN) {
    if (up) return { state }; // a wheel is never released
    // Choosing a line moves the lists and the detail: quick steps all act where the first one did.
    const on = state.wheel && now - state.wheel.time < QUICK ? state.wheel.on : at[y]?.on;
    return { state: { ...state, wheel: { on, time: now } }, act: on && { step: wheel === WHEEL_UP ? -1 : 1, on } };
  }
  if (button !== LEFT) return { state: { ...state, press: null } };
  // The click counts at the release: what the press opened would be given the release.
  if (!up) return { state: { ...state, press: { y, key: at[y]?.key } } };
  const { press, click } = state;
  const next = { ...state, press: null };
  if (press?.y !== y) return { state: next };
  // The entry may have left since it was drawn, or since the first click: then it is not chosen, and another is not in its place.
  const found = (key) => {
    const index = list.findIndex((entry) => entry.key === key);
    return index < 0 ? undefined : { key, index };
  };
  // The first click has moved the lines, maybe: the second one opens what the first one chose, not what is there now.
  if (click?.y === y && now - click.time < QUICK) {
    const first = found(click.key);
    return { state: { ...next, click: null }, act: first && { open: first } };
  }
  const there = press.key !== undefined && at[y]?.key === press.key ? found(press.key) : undefined;
  return {
    state: { ...next, click: there ? { y, key: there.key, time: now } : null },
    act: there && (there.key === choose(list, choice).key ? { open: there } : { choose: there }),
  };
}

// --- Entries -------------------------------------------------------------------------------------------------------------

const NEXT = {
  orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', go: 'you: its plan needs a new go', session: 'the session',
};
// The signs of a stuck line are those of its group: only the words of its cause are wanted here.
const CAUSES = {
  'failed-start': 'start failed', interrupted: 'interrupted', decision: 'decision to apply', 'failed-twice': 'failed twice',
  blocked: 'report blocked', question: 'report question',
};
const STATES = {
  'at-rest': 'at rest', 'turn-unknown': 'turn unknown', 'handing-over': 'handover in progress', 'failed-start': 'start failed',
  waiting: 'prompt on its screen: go to its window',
};
const WRONG = {
  changed: 'its file has changed: it needs a new go', prerequisite: 'a prerequisite is abandoned', unreadable: 'it cannot be read',
  refused: 'jorch refuses to start it',
};
const MOVERS = {
  nobody: 'nobody', orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', human: 'you', tomorrow: 'nobody',
};

const listOf = (value) => (Array.isArray(value) ? value : []);
const word = (words, key) => (Object.hasOwn(words, key) ? words[key] : String(key));
const opens = (address) => (typeof address === 'string' && /^S\d+$/.test(address) ? address : null);
// The sign and the tone of a key of the marks of the web pages; the word is that of the live views, where they give one.
const mark = (key) => {
  const [glyph, tone, name] = markOf(key, '');
  return { glyph, tone, name };
};
const planKey = (repo, name) => `${repo}\n${name}`;
const clock = (at, now) => (typeof at === 'number' ? time(at, now) : 'unknown');
const until = (ends, now) => (ends === null ? 'until you lift it: say so in any session of jorch' : `until ${clock(ends, now)}`);

function queueWaits({ wait, declined, held, requires }) {
  if (wait === null) return 'can start';
  if (wait === 'prerequisite') return `waits for the plan ${listOf(requires).map((one) => one.name).join(', ')}`;
  if (wait === 'instruction') return `held by instruction ${held?.instruction ?? 'unknown'}`;
  if (wait === 'over-quota') return declined ? 'waits for tomorrow' : 'waits for your go-ahead: ceiling of the day passed';
  const words = {
    repository: 'waits for its repository', changed: 'waits for a new go: its file has changed', refused: 'jorch refuses to start it',
    setting: 'waits for the setting of the slots', 'no-slot': 'waits for a free slot', unreadable: 'waits for git, to read its file',
  };
  return Object.hasOwn(words, wait) ? words[wait] : `waits for: ${wait}`;
}

// What a stuck session says of itself, below what the human has to do.
function stuckTexts(one, now) {
  return [
    one.cause === 'decision' && `Answer to apply: ${one.text ?? 'unknown'}`,
    (one.cause === 'blocked' || one.cause === 'question')
      && (one.text ? `${one.address} wrote, as its open points:\n${one.text}` : `Open points: ${one.text === null ? 'unknown' : 'none'}`),
    one.handover && handoverSaying(one.address, one.handover),
    one.gateOpen && 'Its question cannot be answered until it is resumed.',
    one.gateAnswered && 'Its question has your answer, which jorch has not counted yet.',
    one.held && `Your instruction ${one.held.instruction} is in force: jorch refuses to let the orchestrator resume it, ${until(one.held.ends, now)}.`,
    `Plan: ${one.plan ?? 'none'}${one.over ? ', its run is over' : ''}.`,
  ];
}

// How to have a new go asked, as `Asking` of the overview says it.
function asking(wait, plan) {
  const announced = wait.announced && `Its new go is announced: ${wait.announced}, below.`;
  if (wait.tell) {
    return { commands: [], texts: [announced, `You: tell the orchestrator, ${wait.tell.address} ${wait.tell.name}, in its window: ask a new go for ${plan}.`] };
  }
  if (!wait.command) return { commands: [], texts: [announced, `You: once the orchestrator is back, tell it, in its window: ask a new go for ${plan}.`] };
  return {
    commands: [['You: start an orchestrator on this repository:', wait.command]],
    texts: [announced, `It closes the last one, which is on another repository. Then tell it: ask a new go for ${plan}.`, keyed(wait.keyed)],
  };
}
const keyed = (address) => address && `The API key of the orchestrator ${address} pays for the new sessions. Put the path of its file, between quotes, `
  + `in the place of <the same key file>: jorch export gives it, as the key_file of ${address}.`;

// The entry of each kind that waits: what its line says, which window Enter opens, and what its detail holds. `ran`: its session
// is that of a run of its plan.
const WAITS = {
  gate: (wait, now, ran) => ({
    key: `gate ${wait.gate}`, address: wait.address, name: wait.name, open: wait.address, text: wait.question || `${wait.type} asked`,
    // The orchestrator asks the go of a plan that it has not run.
    context: [wait.plan && `${ran ? 'run of' : 'plan'} ${wait.plan}`, wait.type === 'arbitration' ? wait.gate : `${wait.type} ${wait.gate}`,
      `asked ${clock(wait.since, now)}`],
    texts: [wait.question, answers(wait.options), wait.commit && `Commit to try: ${wait.commit}`, wait.repo && `Repository: ${wait.repo}`],
  }),
  'no-go': (wait) => {
    const ask = asking(wait, wait.plan);
    return {
      key: `no-go ${wait.address}`, address: wait.address, name: wait.name, open: wait.tell?.address,
      text: `the plan ${wait.plan} needs a new go`, context: [`run of ${wait.plan}`],
      commands: [...ask.commands, ['Or give the run up, which frees its slot and keeps the branch:', `jorch abandon ${wait.address}`]],
      texts: [...ask.texts, `Nothing of this run goes on without a new go of its plan, and it keeps its slot.`, `Repository: ${wait.repo}`],
    };
  },
  plan: (wait) => {
    const gone = wait.problem && !wait.act;
    const ask = wait.cause === 'unreadable' ? { commands: [], texts: ['You: end what stops the read.'] } : asking(wait, wait.name);
    const first = wait.cause === 'prerequisite'
      ? `Abandoned, so never to be done: ${listOf(wait.requires).join(', ')}. You: take it out of the requires of the plan on the trunk, by a commit of yours, then have a new go asked. To give this plan up too, have its go asked as it is, and answer “Not now”.`
      : wait.act ? `You: ${wait.act}.`
        : wait.cause === 'changed' && wait.problem ? 'You: have the go asked with the new path of the file if it was moved, else put it back first.' : null;
    return {
      key: `plan ${planKey(wait.repo, wait.name)}`, plan: wait.name, open: wait.tell?.address, text: word(WRONG, wait.cause),
      context: [`plan of ${wait.repo}`],
      commands: [...ask.commands, ...(gone ? [['Only if the file is gone for good, withdraw the go:', `jorch gate withdraw ${wait.name}`]] : [])],
      texts: [first, ...ask.texts, wait.problem && `What is wrong: ${wait.problem}.`, `File: ${wait.path}`,
        wait.cause !== 'unreadable' && 'The answer “Not now” withdraws the go already given.'],
    };
  },
  ceiling: (wait) => ({
    key: 'ceiling', open: wait.tell?.address, text: `The ceiling of the day is passed: ${listOf(wait.plans).join(', ')}`,
    context: ['The ceiling of the day is passed'],
    texts: [wait.tell
      ? `You: write to the orchestrator, ${wait.tell.address} ${wait.tell.name}, in its window: it then asks you whether to launch.`
      : 'You: once the orchestrator is back, write to it in its window: it then asks you whether to launch.',
    `Waiting for it: ${listOf(wait.plans).join(', ')}. What runs goes on.`],
  }),
  request: (wait) => ({
    key: `request ${wait.request}`, address: wait.address, name: wait.name, open: wait.address,
    text: `${wait.request} overdue: ${wait.text?.text ?? ''}`, context: [wait.request, wait.type, 'overdue'],
    commands: [['Once it is answered, take this entry away:', `jorch ack ${wait.notice}`]],
    texts: [`You: tell the orchestrator, in its window, to answer ${wait.request}.`,
      wait.from && `As ${partyName(wait.from, true)} asks it:\n${wait.text?.text ?? ''}`,
      wait.text?.left > 0 && `${wait.text.left} characters more are left out.`],
  }),
  unacknowledged: (wait) => ({
    key: `late ${wait.address}`, address: wait.address, name: wait.name, open: wait.address,
    text: `has not acknowledged ${listOf(wait.instructions).join(', ')}`, context: ['not acknowledged'],
    commands: [['To take this entry away:', `jorch ack ${wait.notice}`]],
    texts: [`Late to acknowledge: ${listOf(wait.instructions).join(', ')}. You: look at the window of this session.`,
      wait.orchestrator && 'It is the orchestrator: the notice may be about something else as well. Read jorch status first.'],
  }),
  handover: (wait) => ({
    key: `handover ${wait.address}`, address: wait.address, name: wait.name, open: wait.address,
    text: `handover given up ${wait.times} times in a row`, context: ['handover given up'],
    commands: listOf(wait.notices).map((notice, index) => [index ? null : 'To take this entry away:', `jorch ack ${notice}`]),
    texts: [`Its handover was given up ${wait.times} times in a row. It still has its job. You: look at its window.`,
      wait.reason !== null && `What jorch says of the last one: ${wait.reason}`],
  }),
  // Never the address of the former one: its window is gone.
  orchestrator: (wait) => {
    const title = `${wait.former ? 'Restart' : 'Start'} the orchestrator`;
    return {
      key: 'orchestrator', text: title, context: [title],
      commands: wait.resume ? [['You: run this command:', wait.resume], ['Only if that fails, start another one:', wait.command]]
        : [['You: run this command:', wait.command]],
      texts: [wait.former ? `No orchestrator is running. The last one was ${wait.former}.` : 'No session has been the orchestrator yet.',
        wait.resume && `${wait.former} goes on with its conversation and its payer. Another one has not that conversation.`,
        keyed(wait.keyed)],
    };
  },
  setting: (wait) => ({
    key: 'setting', text: 'The setting of the slots cannot be read', context: ['The setting of the slots cannot be read'],
    texts: ['You: correct it. The orchestrator launches nothing until then.', `File: ${wait.file}`, `What is wrong: ${wait.problem}.`],
  }),
  repository: (wait) => ({
    key: `repository ${wait.name}`, plan: wait.name, text: `jorch cannot work in this repository: ${wait.problem}`,
    context: ['repository'], commands: wait.command ? [['To type:', wait.command]] : [],
    texts: [`You: ${wait.act}.`, `What is wrong: ${wait.problem}.`],
  }),
};

// An entry of a kind that is newer than this version: all that it holds tells it from another one.
const unknown = (wait) => ({
  key: `unknown ${JSON.stringify(wait)}`, address: wait.address, name: wait.name, text: `An entry that this version does not know (${wait.kind})`,
  context: [`kind ${wait.kind}`], commands: typeof wait.command === 'string' ? [['To type:', wait.command]] : [],
  texts: ['You: read jorch status.'],
});

function answers(options) {
  if (!Array.isArray(options)) return null;
  if (!options.length) return 'Its answers cannot be read: see its window.';
  return options.map(({ label, text }, index) => `  ${index + 1}. ${label}${text ? `: ${text}` : ''}`).join('\n');
}

function announcedEntry(one, now) {
  const closure = one.type === 'closure';
  return {
    key: `announced ${one.gate}`, address: one.address, name: one.name, open: one.address, text: `announced: ${one.question}`,
    mark: 'gate.announced', since: one.since,
    context: [!closure && one.plan && `plan ${one.plan}`, `${one.type} ${one.gate}`, `announced ${clock(one.since, now)}`],
    texts: [`No question is on screen. To ${closure ? 'close' : 'give this go'}, write “yes to ${one.gate}” in its window: a bare yes counts only for the last message there.`,
      one.question, one.repo && `Repository: ${one.repo}`],
  };
}

function stuckEntry(one, now) {
  return {
    key: `session ${one.address}`, section: 'WORKING', group: 'stuck', address: one.address, name: one.name, open: one.address,
    text: `${word(CAUSES, one.cause)}, next: ${word(NEXT, one.next)}`, since: one.sign,
    context: [one.plan && `run of ${one.plan}`, word(CAUSES, one.cause)],
    texts: [`Next: ${word(NEXT, one.next)}.`, ...stuckTexts(one, now)],
  };
}

function runningEntry(one) {
  const prompt = one.state === 'waiting';
  // At work, a session says its task, or nothing more for the orchestrator: its sign and its place say that it works.
  const state = !one.works ? word(STATES, one.state) : one.task || one.type === 'orchestrator' ? null : 'working';
  const said = [one.type, one.task && `task ${one.task.state}`, state].filter(Boolean).join(', ');
  return {
    key: `session ${one.address}`, section: 'WORKING', group: one.works ? 'working' : 'at-rest', mark: prompt ? 'session.waiting' : undefined,
    address: one.address, name: one.name, open: one.address, text: said, since: one.sign,
    context: [one.plan ? `${one.type} of ${one.plan}` : one.type],
    texts: [
      prompt && 'A prompt is on its screen, for a permission for instance: press Enter and answer in its window.',
      `State: ${one.works ? 'working' : word(STATES, one.state)}.`,
      one.task && `Task: ${one.task.state}${one.task.failures ? `, failures: ${one.task.failures}` : ''}.`,
      one.noGo && 'Its plan is no go.',
      one.over && `The run of ${one.plan} is over.`,
      one.integration && `Integration: ${one.notAccepted ? 'not merged, your yes was missing' : one.integration}.`,
      one.report && `Last report: version ${one.report.version}, ${one.report.verdict}${one.report.stale ? ', which no longer counts' : ''}.`,
      one.handover && handoverSaying(one.address, one.handover),
    ],
  };
}

function queueEntry(one, now) {
  return {
    key: `queue ${planKey(one.repo, one.name)}`, section: 'QUEUE', group: 'queue', plan: one.name, text: queueWaits(one),
    context: [`plan of ${one.repo}`],
    texts: [
      `In the queue: ${queueWaits(one)}.`,
      one.declined && `As you said to wait (${one.declined}): nothing is asked of you.`,
      one.held && `The instruction is in force ${until(one.held.ends, now)}.`,
      `Next: ${word(MOVERS, one.next)}.`,
      one.problem && `What is wrong: ${one.problem}.`,
      ...listOf(one.requires).map((before) => `Prerequisite ${before.name}: ${before.state ?? 'no go asked'}.`),
      one.level && `Level asked for: ${one.level}`,
      `Go given: ${clock(one.since, now)}. File: ${one.path}`,
    ],
  };
}

/**
 * The lines of the lists, in their order, one for each thing that the overview holds but where the table of docs/live-views.md
 * says two. `group` is that of its number, none for what is only announced.
 */
export function entries(overview, now) {
  if (!overview) return [];
  const [stuck, running] = [listOf(overview.stuck), listOf(overview.running)];
  const sessions = new Map([...running, ...stuck].map((one) => [one.address, one]));
  const waiting = listOf(overview.waiting);
  // The question of the human comes first: these have no line in WORKING, and their plan none in QUEUE.
  const taken = new Set(waiting.filter((wait) => wait.kind === 'gate' || wait.kind === 'no-go').map((wait) => wait.address));
  const plans = new Set(waiting.filter((wait) => wait.kind === 'plan').map((wait) => planKey(wait.repo, wait.name)));
  const forYou = waiting.map((wait) => {
    const session = sessions.get(wait.address);
    const made = Object.hasOwn(WAITS, wait.kind) ? WAITS[wait.kind](wait, now, session?.type === 'run' || session?.run === true) : unknown(wait);
    const held = (wait.kind === 'gate' || wait.kind === 'no-go') && stuck.find((one) => one.address === wait.address);
    return {
      ...made, section: 'FOR YOU', group: 'waiting', since: wait.since,
      // The cause of a stuck session that has no line of its own is not lost.
      texts: [...made.texts, held && `Stuck: ${word(CAUSES, held.cause)}. Next: ${word(NEXT, held.next)}.`, ...(held ? stuckTexts(held, now) : [])],
    };
  });
  const announced = listOf(overview.announced).map((one) => ({ ...announcedEntry(one, now), section: 'FOR YOU', group: null }));
  const all = [
    ...forYou,
    ...announced,
    ...stuck.filter((one) => !taken.has(one.address)).map((one) => stuckEntry(one, now)),
    ...[true, false].flatMap((works) => running.filter((one) => Boolean(one.works) === works && !taken.has(one.address)).map(runningEntry)),
    ...listOf(overview.queue).filter((one) => !plans.has(planKey(one.repo, one.name))).map((one) => queueEntry(one, now)),
  ];
  const seen = new Map();
  return all.map((entry) => {
    const session = sessions.get(entry.address);
    // Two entries alike, as two of an unknown kind, are still two places to choose.
    const count = seen.get(entry.key) ?? 0;
    seen.set(entry.key, count + 1);
    return {
      ...entry,
      key: count ? `${entry.key}\n${count}` : entry.key,
      open: opens(entry.open),
      since: entry.since ?? (entry.section === 'FOR YOU' ? session?.sign : null) ?? null,
      mark: entry.mark ?? `group.${entry.group}`,
    };
  });
}

/** Where the choice is in `list`: on its entry, else on the line that has taken its place. */
export function choose(list, { key, index }) {
  if (!list.length) return { key, index };
  const found = list.findIndex((entry) => entry.key === key);
  const at = found >= 0 ? found : Math.max(0, Math.min(index, list.length - 1));
  return { key: list[at].key, index: at };
}

export function move(list, choice, by) {
  const { index } = choose(list, choice);
  return choose(list, { key: null, index: index + by });
}

// --- The screen ----------------------------------------------------------------------------------------------------------

// A line is a list of parts `[text, style]`: the text is cut to the width before any style is written around it.
function paint(parts, width, color, selected = false) {
  let left = width;
  let out = '';
  for (const [text, style = {}] of parts) {
    if (left <= 0) break;
    const fits = cut(text, left);
    left -= widthOf(fits);
    // On the chosen line, inverted as a whole, a colour would become that of the background.
    const codes = [selected && 7, style.bold && 1, color && !selected && TONES[style.tone]].filter(Boolean);
    out += codes.length ? `\x1b[${codes.join(';')}m${fits}${RESET}` : fits;
  }
  return out;
}

// Parts that are never cut: on as many lines as they take, `gap` columns apart.
function flow(groups, width, gap) {
  const lines = [];
  let line = [];
  let used = 0;
  for (const group of groups) {
    const columns = group.reduce((sum, [text]) => sum + widthOf(text), 0);
    if (line.length && used + gap + columns > width) {
      lines.push(line);
      line = [];
      used = 0;
    }
    if (line.length) {
      line.push([' '.repeat(gap)]);
      used += gap;
    }
    line.push(...group);
    used += columns;
  }
  if (line.length) lines.push(line);
  return lines;
}

function numbers(list, overview, live) {
  const listed = {
    waiting: overview?.waiting, stuck: overview?.stuck, working: overview?.running, 'at-rest': overview?.running, queue: overview?.queue,
  };
  return Object.entries(listed).map(([group, source]) => {
    const count = list.filter((entry) => entry.group === group).length;
    const { glyph, tone, name } = mark(`group.${group}`);
    // A group never read, or empty at a read that is not the present one, is not known to be empty.
    const known = source && (count || live);
    return [[`${glyph} ${known ? count : '?'} ${name}`, { tone: known && count ? tone : null, bold: Boolean(known && count) }]];
  });
}

// What the state of the reads asks of the human, as the line of the connection of the web pages says it.
function toDo(status, { folder, schema, error }) {
  if (status === 'needs-recovery') return 'Run a jorch command: it repairs the registry.';
  if (status === 'no-registry') return `Folder read: ${folder}. Start jorch on a repository, or start the console with JORCH_STATE_DIR set to the folder of its registry.`;
  if (status === 'unreadable') return `${error ? `What stops the read: ${error}. ` : ''}Repair the registry or its permissions.`;
  if (status === 'busy') return 'Close the other program that keeps the registry locked, such as a database browser.';
  if (status === 'disconnected') return 'The read does not answer: quit with q, and start the console again.';
  if (status !== 'other-schema') return '';
  const { found, known } = schema;
  const said = `The registry has schema ${found ?? 'unknown'} and the console reads schemas ${new Intl.ListFormat('en-GB').format(known.map(String))}`;
  if (found === null) return `${said}: repair the registry, or start the console on another one.`;
  if (known.includes(found)) return `${said}, yet a table or a column is missing: update jorch or the console, or repair the registry.`;
  return `${said}: update the one that is behind.`;
}

// The state of the reads: `received` is when its message came, or when the reads started while none has, and nothing for too
// long is a silence.
function reading(message, now) {
  if (!message) return 'connecting';
  return ['live', 'connecting'].includes(message.status) && now - message.received > SILENT ? 'disconnected' : message.status;
}

// The list of entry lines, the headers and what a section says when it has none, with the place of the chosen one.
function lists(list, chosen, { overview, status, readAt, width, color, now }) {
  const sessions = list.filter((entry) => entry.address !== undefined);
  const address = Math.max(3, ...sessions.map((entry) => widthOf(clean(entry.address))));
  const name = Math.min(16, Math.max(10, ...sessions.map((entry) => widthOf(clean(entry.name)))));
  const live = status === 'live';
  const rows = [];
  const keys = []; // of the entry of each row that has one
  let at = 0;
  let head = 0;
  for (const [section, none, taken] of [
    ['FOR YOU', 'Nothing waits for you.', false],
    ['WORKING', 'is stuck, working or at rest.', listOf(overview?.waiting).some((wait) => wait.kind === 'gate' || wait.kind === 'no-go')],
    ['QUEUE', 'waits in the queue.', listOf(overview?.waiting).some((wait) => wait.kind === 'plan')],
  ]) {
    const title = `${section}${overview && !live ? ' (as last read)' : ''}`;
    const slots = overview?.slots;
    const right = section === 'WORKING' && slots ? clean(`slots ${listOf(slots.holders).length} of ${slots.total ?? 'unknown'}`) : '';
    const header = rows.length;
    rows.push(paint([[pad(title, width - widthOf(right)), { bold: true }], [right]], width, color));
    const own = list.filter((entry) => entry.section === section);
    for (const entry of own) {
      const { glyph, tone } = mark(entry.mark);
      const selected = entry === chosen;
      const since = entry.since === null || typeof entry.since !== 'number' ? '' : duration(now - entry.since);
      const label = entry.address !== undefined ? `${pad(clean(entry.address), address)} ${pad(cut(clean(entry.name), name), name)} `
        : entry.plan !== undefined ? `${pad(clean(entry.plan), address + name + 1)} ` : '';
      const room = width - (since ? widthOf(since) + 2 : 0);
      const left = cut(`${selected ? '>' : ' '} ${pad(glyph, 2)} ${label}${clean(entry.text)}`, room);
      const start = `${selected ? '>' : ' '} `;
      const sign = left.slice(start.length, start.length + glyph.length);
      const rest = left.slice(start.length + glyph.length);
      rows.push(paint([[start], [sign, { tone }], [since ? `${pad(rest, width - widthOf(start + sign) - widthOf(since))}${since}` : rest]],
        width, color, selected));
      keys[rows.length - 1] = entry.key;
      if (selected) {
        at = rows.length - 1;
        head = entry === own[0] ? header : at;
      }
    }
    if (own.length) continue;
    const nobody = section === 'FOR YOU' ? none
      : taken ? `No other ${section === 'WORKING' ? 'session' : 'plan'} ${none}` : `No ${section === 'WORKING' ? 'session' : 'plan'} ${none}`;
    const said = !overview ? `Unknown: the registry ${readAt ? 'cannot be read now' : 'has not been read'}.`
      : live ? nobody : 'Unknown now: nothing was here at the last read.';
    rows.push(paint([[`  ${said}`]], width, color));
  }
  return { rows, keys, at, head };
}

// The detail of the chosen entry, in blocks: its head, then the commands, before the texts. With the mouse off, a command whose
// rows are `high` at most has them as the terminal cuts it, and `one`, the text to write in one go, so that a selection copies it.
function detail(entry, width, color, { cols, mouse, high }) {
  if (!entry) return [];
  const { glyph, tone } = mark(entry.mark);
  const who = entry.address !== undefined ? `${clean(entry.address)}  ${clean(entry.name)}` : clean(entry.plan ?? '');
  const head = [who, entry.context.filter(Boolean).map(clean).join(', ')].filter(Boolean).join('  ');
  const blocks = [{ lines: wrap(`${glyph.padEnd(2)} ${head}`, width).map((line, index) => (index || !line.startsWith(glyph)
    ? paint([[line]], width, color)
    : paint([[glyph, { tone }], [line.slice(glyph.length), { bold: true }]], width, color))) }];
  for (const [lead, command] of entry.commands ?? []) {
    if (lead) blocks.push({ lines: wrap(lead, width) });
    const one = clean(command);
    const rows = mouse ? [] : screenRows(one, cols);
    blocks.push(!mouse && rows.length <= high ? { lines: rows, command: true, one }
      : { lines: wrap(one, width - 2).map((line) => `  ${line}`), command: true });
  }
  for (const text of entry.texts.filter(Boolean)) blocks.push({ lines: paragraphs(text).flatMap((line) => wrap(line, width)) });
  return blocks;
}

/**
 * The place in the detail of the entry `key`, `by` lines lower. It stops at both ends, `last` being the lower one as last drawn,
 * so that several steps between two drawings count as they are given.
 */
export function scrolled(scroll, key, by) {
  const { from, last = Infinity } = scroll.key === key ? scroll : { from: 0 };
  return { key, from: Math.max(0, Math.min(from + by, last)), last };
}

// The lines of the detail in `room` lines, from the line `from` when it is too high: the last one then says so. `wraps` are the
// commands to write in one go, each at its line `at`, over `count` lines.
function fitted(entry, room, from, { width, cols, mouse, color }) {
  const made = (high) => detail(entry, width, color, { cols, mouse, high });
  const height = (blocks) => blocks.reduce((sum, block) => sum + block.lines.length, 0);
  let blocks = made(room);
  const over = height(blocks) > room;
  const high = over ? room - 1 : room;
  if (over) blocks = made(high);
  const last = Math.max(0, height(blocks) - high);
  const first = Math.max(0, Math.min(from, last));
  const lines = [];
  const wraps = [];
  let start = -first;
  for (const block of blocks) {
    const count = block.lines.length;
    const whole = start >= 0 && start + count <= high;
    // A command is not shown in part, unless it is higher than the detail: it would be taken for the whole one.
    const blank = block.command && count <= high && !whole;
    block.lines.forEach((line, index) => {
      if (start + index >= 0 && start + index < high) lines.push(blank ? '' : line);
    });
    if (block.one !== undefined && whole) wraps.push({ at: start, count, text: block.one });
    start += count;
  }
  if (!over) return { lines, wraps, from: first, last };
  const [where, keys] = first === 0 ? ['below', 'd'] : first === last ? ['above', 'u'] : ['above and below', 'd, u'];
  const more = `… more ${where}: ${keys}${mouse ? ' or the wheel' : ''}`;
  return { lines: [...lines, paint([[more]], width, color)], wraps, from: first, last };
}

/**
 * The lines to draw, at most `rows`, none wider than `cols - 1`: the last column is left free, so that nothing wraps or
 * scrolls. `message` is the last one of the reads, with `received`, when it came; `top`, the first line shown of the lists;
 * `scroll`, that of the detail, its first line `from`, with the `key` of its entry; `notice`, what the last key has to say;
 * `mouse`, whether the mouse is on. Off, a command may take the whole width: `wraps` says at which line `at`, over how many,
 * `count`, the terminal is to wrap the `text` by itself. Returns the lines, `wraps` and `at`, what each line holds:
 * `{ on: 'lists', key }` for an entry, `{ on: 'lists' }`, `{ on: 'detail' }` or nothing; then the choice, the `top` and the
 * `scroll` that hold now.
 */
export function render({
  message, choice = { key: null, index: 0 }, top = 0, scroll = { key: null, from: 0 }, notice = '', mouse = true, cols, rows, now,
  color = false,
}) {
  const width = cols - 1;
  if (cols < MIN_COLS || rows < MIN_ROWS) {
    return { lines: [cut(`Needs a terminal of ${MIN_COLS}x${MIN_ROWS}, q quits`, width)], wraps: [], at: [], top, choice, scroll };
  }
  const overview = message?.overview ?? null;
  const status = reading(message, now);
  const list = entries(overview, now);
  const held = choose(list, choice);
  const chosen = list[held.index];
  const rule = '─'.repeat(width);
  const head = [...flow(numbers(list, overview, status === 'live'), width, 3).map((parts) => paint(parts, width, color)), rule];

  const { glyph, tone, name } = mark(`connection.${status}`);
  const readAt = message?.readAt;
  const state = [[glyph, { tone }], [` ${name.toLowerCase()}, read ${readAt ? time(readAt, now, true) : 'unknown'}`]];
  const keys = [['↑↓', { bold: true }], [' choose  '], ['Enter', { bold: true }], [' open its window  '], ['q', { bold: true }], [' quit  '],
    ['m', { bold: true }], [` mouse: ${mouse ? 'on' : 'off'}`]];
  const length = (parts) => parts.reduce((sum, [text]) => sum + widthOf(text), 0);
  const gap = width - length(keys) - length(state);
  const footer = gap >= 3 ? [[...keys, [' '.repeat(gap)], ...state]] : [keys, state];
  // The sentence of the state, then what the last key has said, each on a few lines at most.
  const atMost = (sentence, most) => {
    const lines = sentence ? wrap(clean(sentence), width) : [];
    return lines.length > most ? [...lines.slice(0, most - 1), cut(`${lines[most - 1].trimEnd()} …`, width)] : lines;
  };
  const after = [...atMost(status === 'live' ? '' : toDo(status, message), 5), ...atMost(notice, 3)];
  const tail = [...after, ...footer.map((parts) => paint(parts, width, color))];

  // The detail takes half of the height at most, and leaves 3 lines at least to the lists.
  const room = rows - head.length - tail.length - 1;
  // The detail goes back to its top when another entry is chosen.
  const from = scroll.key === held.key ? scroll.from : 0;
  const shown = fitted(chosen, Math.max(1, Math.min(Math.floor(rows / 2), room - 4)), from, { width, cols, mouse, color });
  const below = [...(shown.lines.length ? [rule, ...shown.lines] : []), rule, ...tail];

  const height = rows - head.length - below.length;
  const body = lists(list, chosen, { overview, status, readAt, width, color, now });
  // The chosen line is always in sight, and the title of its section with its first one.
  let first = Math.min(top, Math.max(0, body.rows.length - height));
  if (body.head < first) first = body.head;
  if (body.at >= first + height) first = body.at - height + 1;
  const window = body.rows.slice(first, first + height);
  while (window.length < height) window.push('');

  const under = head.length + height + 1; // the first line of the detail
  const at = [];
  window.forEach((line, index) => (at[head.length + index] = { on: 'lists', key: body.keys[first + index] }));
  shown.lines.forEach((line, index) => (at[under + index] = { on: 'detail' }));
  return {
    lines: [...head, ...window, ...below], wraps: shown.wraps.map((one) => ({ ...one, at: under + one.at })), at, top: first, choice: held,
    scroll: chosen ? { key: held.key, from: shown.from, last: shown.last } : scroll,
  };
}

/**
 * What to write for the terminal to show `frame`, where `drawn` is what the former writes have left on its rows: nothing where
 * nothing has changed, so that a selection is not undone. A row is written at its place, with no new line: the screen cannot
 * scroll. A command of `wraps` is written in one go, with the wrap of the terminal for it alone, after its rows are cleared: after
 * it, clearing to the end of the line would take away a character of the last column.
 */
export function changes(drawn, { lines, wraps }, cols, rows) {
  const holds = Array.from({ length: Math.max(rows || 0, lines.length) }, (_, row) => lines[row] ?? '');
  for (const { at, count, text } of wraps) {
    for (let index = 0; index < count; index += 1) holds[at + index] = `\n${index}\n${cols}\n${text}`;
  }
  const place = (row) => `\x1b[${row + 1};1H`;
  let out = '';
  for (let row = 0; row < holds.length; row += 1) {
    const command = wraps.find((one) => one.at === row);
    if (command) {
      const its = Array.from({ length: command.count }, (_, index) => row + index);
      if (its.some((one) => holds[one] !== drawn[one])) {
        out += `${its.map((one) => `${place(one)}\x1b[K`).join('')}${place(row)}\x1b[?7h${command.text}\x1b[?7l`;
      }
      row += command.count - 1;
    } else if (holds[row] !== drawn[row]) out += `${place(row)}${holds[row]}\x1b[K`;
  }
  return { out, drawn: holds };
}
