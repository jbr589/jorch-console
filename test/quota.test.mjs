// The Claude quota on `/sessions`: what the server makes of `usage.json`, `config.json` and the answers about the ceiling, and the
// words of the page. All times are fixed, in one time zone.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { quotaLines } from '../app/sessions/quota.ts';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { addEvent, addSession, makeRegistry, orchestrator } from './support/registry.mjs';

process.env.TZ = 'Europe/Paris';

// From Monday 28 December, by its day of December (32 and more are in January), and its time.
const at = (day, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = at(28, 17, 29);
// The example of jorch: 31.4% used on Monday at 0:00, reset on Thursday at 12:00, so a ceiling of 51% on Monday.
const RESETS = at(31, 12);
const WEEK = { at: at(28, 17), used: 38, resets: RESETS, start: { at: at(28), used: 31.4 } };
const FIVE = { at: at(28, 17), used: 12.4, resets: at(28, 19) };
const DAY = (day) => `2026-12-${day}`;

const write = (registry, name, content) => writeFileSync(join(registry.dir, name), content);
const usage = (registry, windows) => write(registry, 'usage.json', JSON.stringify(windows));

function made(t, { week = WEEK, five, schema } = {}) {
  const registry = makeRegistry(t, { schema });
  orchestrator(registry);
  usage(registry, { seven_day: week, five_hour: five });
  return registry;
}

function read(t, registry, now = NOW) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = readOverview(reader, { now });
  assert.equal(status, 'ok');
  return value;
}
const quota = (t, registry, now) => read(t, registry, now).quota;
const ceiling = (t, registry, now) => quota(t, registry, now).ceiling;

const OPTIONS = {
  over: [['Launch until midnight', 'over', 'x'], ['Wait until tomorrow', 'wait', 'x']],
  set: [['Set it', 'set', 'x'], ['Keep the computed one', 'keep', 'x']],
  choice: [['Launch until midnight', null, 'x'], ['Wait until tomorrow', null, 'x']],
};
/** A question about the ceiling, of the orchestrator, decided at `decided`. */
function gate(registry, id, decision, decided, { target = DAY(28), options = OPTIONS.over, ...row } = {}) {
  registry.insert('gate', {
    id, session: 'S1', type: 'arbitration', subject: 'usage', target, question: 'May the plans start?', options: JSON.stringify(options),
    state: 'decided', answer: 'made up', decision, decided_at: decided, asked_at: decided - MINUTE, ...row,
  });
}
const correction = (registry, id, to, decided, row = {}) =>
  gate(registry, id, 'set', decided, { target: `${DAY(28)} ${to}`, options: OPTIONS.set, ...row });

test('D1: the share used, the part of today, the ceiling, the reset, the reading and the window of 5 hours', (t) => {
  const registry = made(t, { five: FIVE });
  assert.deepEqual(quota(t, registry), {
    problem: null, read: WEEK.at, week: { used: 38, resets: RESETS, today: 7 }, reset: null, stale: false,
    five: { used: 12.4, resets: FIVE.resets, past: false },
    ceiling: { off: null, wrong: null, share: 51, set: null, passed: false, yes: null, no: null },
  });
  usage(registry, { seven_day: { ...WEEK, used: 45.6, start: { at: at(28), used: 40 } } });
  const next = quota(t, registry);
  // 40 + 60 × 24 / 84, to the millionth.
  assert.deepEqual([next.week.used, next.week.today, next.ceiling.share, next.five], [45.6, 6, 57.142857, null]);
  // Less than at the start of the day is no negative part.
  usage(registry, { seven_day: { ...WEEK, used: 30 } });
  assert.equal(quota(t, registry).week.today, 0);
});

test('D1: after midnight without a reading, nothing of the day is used and the ceiling is that of the new day', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 40 } });
  const next = quota(t, registry, at(29, 10));
  assert.deepEqual([next.week.today, next.ceiling.share], [0, 64]);
  // At midnight itself, the day is the new one.
  assert.equal(quota(t, registry, at(29)).week.today, 0);
  assert.equal(quota(t, registry, at(29) - 1).week.today, 9);
  // A start of the day that is of a later day gives no ceiling.
  usage(registry, { seven_day: { ...WEEK, used: 99, start: { at: at(29), used: 40 } } });
  assert.deepEqual([ceiling(t, registry).share, ceiling(t, registry).passed], [null, false]);
  usage(registry, { seven_day: { ...WEEK, used: 40 } });
  // On the day of the reset, all that is left may be used until it.
  assert.equal(ceiling(t, registry, at(31, 1)).share, 100);
});

test('D1: the ceiling is passed from the share that equals it, but not once a yes is given', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 50.9 } });
  assert.equal(ceiling(t, registry).passed, false);
  usage(registry, { seven_day: { ...WEEK, used: 51 } });
  assert.equal(ceiling(t, registry).passed, true);
});

test('D2: a yes and a wait of today count, not those of another day, one still asked, or a choice of a session', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 60 } });
  const found = () => {
    const { yes, no, passed } = ceiling(t, registry);
    return [yes, no, passed];
  };
  gate(registry, 1, 'over', at(27, 10), { target: DAY(27) });
  gate(registry, 2, null, at(28, 9), { state: 'asked', decided_at: null });
  gate(registry, 3, 'over', at(28, 10), { options: OPTIONS.choice });
  // Nor a gate of another subject or type, whatever its answers.
  gate(registry, 11, 'over', at(28, 10), { subject: 'graft' });
  gate(registry, 12, 'over', at(28, 10), { type: 'closure' });
  assert.deepEqual(found(), [null, null, true]);
  gate(registry, 4, 'over', at(28, 11));
  assert.deepEqual(found(), ['G4', null, true]);
  // The last decided one counts.
  gate(registry, 5, 'wait', at(28, 12));
  assert.deepEqual(found(), [null, 'G5', true]);
  // Of two decided at one time, the later question; one without a decision ends the former ones.
  gate(registry, 6, 'over', at(28, 12));
  assert.deepEqual(found(), ['G6', null, true]);
  gate(registry, 7, null, at(28, 13));
  assert.deepEqual(found(), [null, null, true]);
  // The last answer, not the last question.
  gate(registry, 8, 'over', at(28, 15));
  gate(registry, 9, 'wait', at(28, 14));
  assert.deepEqual(found(), ['G8', null, true]);
  // Answered and not judged yet, a question changes nothing.
  registry.exec(`UPDATE gate SET tool_use = 'call-1', decided_at = ${at(28, 16)} WHERE id = 2`);
  assert.deepEqual(found(), ['G8', null, true]);
});

test('D2: a wait ends with a reset of the week given after it, a yes at midnight only', (t) => {
  const registry = made(t, { week: { ...WEEK, reset: at(28, 8) } });
  gate(registry, 1, 'wait', at(28, 9));
  // The reset came before the answer: it holds.
  assert.equal(ceiling(t, registry).no, 'G1');
  usage(registry, { seven_day: { ...WEEK, reset: at(28, 10) } });
  assert.equal(ceiling(t, registry).no, null);
  gate(registry, 2, 'over', at(28, 9, 30));
  assert.equal(ceiling(t, registry).yes, 'G2');
  assert.equal(ceiling(t, registry, at(29, 1)).yes, null);
});

test('D2: a wait ends with a week whose reset is past, though nothing was read since', (t) => {
  const registry = made(t, { week: { ...WEEK, resets: at(28, 12) } });
  gate(registry, 1, 'wait', at(28, 9));
  assert.equal(ceiling(t, registry, at(28, 11)).no, 'G1');
  assert.equal(ceiling(t, registry, at(28, 12)).no, null);
});

test('D2: the correction of today takes the place of the computed ceiling, and of the answer before it only', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 55 } });
  const found = () => {
    const { share, set, passed, yes, no } = ceiling(t, registry);
    return [share, set, passed, yes, no];
  };
  gate(registry, 1, 'wait', at(28, 9));
  correction(registry, 2, 60.5, at(28, 10));
  assert.deepEqual(found(), [60.5, 'G2', false, null, null]);
  // Given after it, an answer counts again.
  gate(registry, 3, 'over', at(28, 11));
  assert.deepEqual(found(), [60.5, 'G2', false, 'G3', null]);
  correction(registry, 4, 40, at(28, 12));
  assert.deepEqual(found(), [40, 'G4', true, null, null]);
  // To keep the computed one takes the correction back, and the answer counts again.
  correction(registry, 5, 0, at(28, 13), { decision: 'keep' });
  assert.deepEqual(found(), [51, null, true, 'G3', null]);
  // That of another day does nothing today, nor does one whose target gives no share.
  correction(registry, 6, 90, at(28, 14), { target: `${DAY(29)} 90` });
  assert.deepEqual(found(), [51, null, true, 'G3', null]);
  correction(registry, 7, 'many', at(28, 14));
  assert.deepEqual(found(), [51, null, true, 'G3', null]);
  // Of an answer and a correction decided at one time, the later question counts.
  gate(registry, 8, 'wait', at(28, 15));
  correction(registry, 9, 60, at(28, 15));
  assert.deepEqual(found(), [60, 'G9', false, null, null]);
  gate(registry, 10, 'over', at(28, 15));
  assert.deepEqual(found(), [60, 'G9', false, 'G10', null]);
});

test('D2: with a correction of 100 there is no ceiling, even with the whole week used', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 100 } });
  correction(registry, 1, 100, at(28, 9));
  const { share, set, passed } = ceiling(t, registry);
  assert.deepEqual([share, set, passed], [100, 'G1', false]);
});

test('D2: a correction ends with a reset of the week later than both its answer and the midnight of its day', (t) => {
  const registry = made(t);
  // Answered on Sunday for Monday: a reset of Sunday night changes nothing.
  correction(registry, 1, 60, at(27, 20));
  const found = (reset) => {
    usage(registry, { seven_day: { ...WEEK, reset } });
    return ceiling(t, registry).set;
  };
  assert.equal(found(at(27, 23)), 'G1');
  assert.equal(found(at(28, 1)), null);
  correction(registry, 2, 70, at(28, 9));
  assert.equal(found(at(28, 8)), 'G2');
  assert.equal(found(at(28, 10)), null);
});

test('D4: no file, then each file that cannot be used, said with what is wrong, and the rest of the page stays', (t) => {
  const registry = made(t);
  const file = join(registry.dir, 'usage.json');
  const none = (problem) => {
    const value = read(t, registry);
    const { quota: found } = value;
    assert.deepEqual([found.problem, found.read, found.week, found.five, found.ceiling.share], [problem, null, null, null, null]);
    assert.deepEqual(value.running.map((one) => one.address), ['S1']);
  };
  rmSync(file);
  none(null);
  for (const [text, problem] of [
    ['', 'usage.json is not JSON'], ['{"seven_day":', 'usage.json is not JSON'],
    ...['null', '[]', '{}', '{"seven_day":null}', JSON.stringify({ seven_day: { ...WEEK, used: 101 } }),
      JSON.stringify({ seven_day: { ...WEEK, start: undefined } }), JSON.stringify({ seven_day: { ...WEEK, resets: 1e20 } }),
      JSON.stringify({ seven_day: WEEK, five_hour: { at: NOW } })].map((text) => [text, 'usage.json does not hold a reading']),
  ]) {
    writeFileSync(file, text);
    none(problem);
  }
  rmSync(file);
  mkdirSync(file);
  none('usage.json is not a file');
  rmSync(file, { recursive: true });
  // Read without a guard, it would hang the server.
  assert.equal(spawnSync('mkfifo', [file]).status, 0);
  none('usage.json is not a file');
  rmSync(file);
  if (process.getuid() !== 0) {
    usage(registry, { seven_day: WEEK });
    chmodSync(file, 0);
    none('usage.json cannot be read (EACCES)');
  }
});

test('D4: a week reset since the reading, and a window of 5 hours reset since', (t) => {
  const registry = made(t, { five: FIVE });
  const before = quota(t, registry, FIVE.resets - 1);
  assert.equal(before.five.past, false);
  assert.equal(quota(t, registry, FIVE.resets).five.past, true);
  assert.deepEqual([quota(t, registry, RESETS - 1).reset, quota(t, registry, RESETS - 1).week.used], [null, 38]);
  const after = quota(t, registry, RESETS);
  assert.deepEqual([after.read, after.week, after.reset, after.ceiling.share, after.ceiling.passed], [WEEK.at, null, RESETS, null, false]);
  usage(registry, { five_hour: FIVE });
  const five = quota(t, registry);
  assert.deepEqual([five.read, five.week, five.reset, five.ceiling.share], [FIVE.at, null, null, null]);
});

test('D4: a reading is out of date once a session without a key has ended a turn more than one hour after it', (t) => {
  const registry = made(t, { week: { ...WEEK, at: at(28, 9), used: 60 } });
  addSession(registry, 'S2', { key_file: '/made/up/key' });
  const stale = () => {
    const found = quota(t, registry);
    assert.equal(found.ceiling.passed, !found.stale);
    return found.stale;
  };
  addEvent(registry, at(28, 10), 'S1', 'Stop'); // one hour, no more
  addEvent(registry, at(28, 12), 'S2', 'Stop'); // paid by a key
  addEvent(registry, at(28, 13), 'S1', 'UserPromptSubmit'); // no end of a turn
  addEvent(registry, NOW - MINUTE, 'S1', 'Stop'); // its reading may still come
  assert.equal(stale(), false);
  addEvent(registry, at(28, 10) + 1, 'S1', 'Stop');
  assert.equal(stale(), true);
  // Read today, what was used today is still known.
  assert.deepEqual([quota(t, registry).week.today, ceiling(t, registry).share], [29, 51]);
  // Read on a former day, neither that nor the ceiling is.
  const next = quota(t, registry, at(29, 10));
  assert.deepEqual([next.stale, next.week.today, next.ceiling.share, next.week.used], [true, null, null, 60]);
});

test('D4: the end of a turn is looked for among the newest events only', (t) => {
  const registry = made(t, { week: { ...WEEK, at: at(28, 9) } });
  addEvent(registry, at(28, 12), 'S1', 'Stop', null, 1);
  addEvent(registry, at(28, 13), 'S1', 'listen', null, 20_000);
  assert.equal(quota(t, registry).stale, true);
  addEvent(registry, at(28, 13), 'S1', 'listen', null, 20_001);
  assert.equal(quota(t, registry).stale, false);
});

test('D4: a registry of schema 2, which keeps no key, ages the reading too', (t) => {
  const registry = made(t, { week: { ...WEEK, at: at(28, 9) }, schema: 2 });
  addEvent(registry, at(28, 12), 'S1', 'Stop');
  assert.equal(quota(t, registry).stale, true);
});

test('D4: a wait holds even when the quota is unknown, and a correction then holds nothing', (t) => {
  const registry = made(t);
  write(registry, 'usage.json', 'no');
  correction(registry, 1, 10, at(28, 9));
  assert.deepEqual([ceiling(t, registry).share, ceiling(t, registry).passed], [10, false]);
  gate(registry, 2, 'wait', at(28, 10));
  assert.equal(ceiling(t, registry).no, 'G2');
});

test('D2: no ceiling with "quota": "none" or a key that pays, and none applied with a setting that cannot be used', (t) => {
  const registry = made(t, { week: { ...WEEK, used: 90 } });
  gate(registry, 1, 'wait', at(28, 9));
  const found = () => {
    const { off, wrong, share, passed, no } = ceiling(t, registry);
    return [off, wrong, share, passed, no];
  };
  assert.deepEqual(found(), [null, null, 51, true, 'G1']);
  write(registry, 'config.json', '{"quota":"none"}');
  assert.deepEqual(found(), ['none', null, null, false, null]);
  for (const [text, wrong] of [
    ['{"quota":"off"}', '"quota" in config.json must be "none" or absent, not "off"'], ['no', 'config.json: it is not valid JSON'],
    ['[]', 'config.json: it does not hold a JSON object'],
  ]) {
    write(registry, 'config.json', text);
    assert.deepEqual(found(), [null, wrong, null, false, 'G1'], text);
  }
  rmSync(join(registry.dir, 'config.json'));
  assert.equal(spawnSync('mkfifo', [join(registry.dir, 'config.json')]).status, 0);
  const value = read(t, registry);
  assert.deepEqual([value.slots.total, value.quota.ceiling.wrong], [null, 'config.json: it is not a file']);
  rmSync(join(registry.dir, 'config.json'));
  registry.exec("UPDATE session SET key_file = '/made/up/key' WHERE address = 'S1'");
  assert.deepEqual(found(), ['key', null, null, false, null]);
  // The share used stays.
  assert.equal(quota(t, registry).week.used, 90);
});

const WRITTEN = (time) => `<${time}>`;
const lines = (change = {}, gates = {}) => quotaLines({
  problem: null, read: 1, week: { used: 37.6, resets: 2, today: 1 }, reset: null, stale: false, five: null, ...change,
  ceiling: { off: null, wrong: null, share: 42.6, set: null, passed: false, yes: null, no: null, ...gates },
}, WRITTEN);

test('D1: the lines of a reading, in words, with what is used and never what is left', () => {
  assert.deepEqual(lines(), [
    'Claude quota, read at <1>: 38% of the week used, 1 point of it today; reset <2>', "Today's ceiling: 43%",
  ]);
  assert.equal(lines({ week: { used: 38, resets: 2, today: 2 } })[0],
    'Claude quota, read at <1>: 38% of the week used, 2 points of it today; reset <2>');
  assert.deepEqual(lines({ five: { used: 11.6, resets: 3, past: false } })[2], '5 hours: 12% used; reset <3>');
});

test('D2: the words of each gate that counts', () => {
  const line = (gates) => lines({}, gates)[1];
  assert.equal(line({ passed: true }), "Today's ceiling: 43%, passed: the orchestrator asks you before a launch");
  assert.equal(line({ passed: true, yes: 'G3' }), "Today's ceiling: 43%, passed; you said to go on until midnight (G3)");
  assert.equal(line({ yes: 'G3' }), "Today's ceiling: 43%; you said to go on until midnight (G3)");
  assert.equal(line({ passed: true, no: 'G4' }), "Today's ceiling: 43%, passed; you said to wait until tomorrow (G4)");
  assert.equal(line({ no: 'G4' }), "Today's ceiling: 43%; you said to wait until tomorrow (G4)");
  assert.equal(line({ share: 60.5, set: 'G5' }), "Today's ceiling: 60.5%, as you set (G5)");
  assert.equal(line({ share: 100, set: 'G5' }), 'No ceiling today, as you set (G5)');
  assert.equal(line({ share: null }), "Today's ceiling: unknown");
  assert.equal(line({ share: null, no: 'G4' }), "Today's ceiling: unknown; you said to wait until tomorrow (G4)");
  assert.equal(line({ off: 'key' }), 'No ceiling: an API key pays for the sessions');
  assert.equal(line({ off: 'none' }), 'No ceiling: "quota" is "none" in config.json');
  assert.equal(line({ wrong: 'made up' }), 'No ceiling is applied: made up');
  assert.equal(line({ wrong: 'made up', no: 'G4' }), 'No ceiling is applied: made up; you said to wait until tomorrow (G4)');
});

test('D4: the words of what is missing, wrong, out of date or reset', () => {
  const first = (change) => lines(change)[0];
  assert.equal(first({ problem: 'usage.json is not JSON', read: null, week: null }), 'Claude quota: unknown: usage.json is not JSON');
  assert.equal(first({ read: null, week: null }),
    'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update');
  assert.equal(first({ week: null }), 'Claude quota, read at <1>: the week not read yet');
  assert.equal(first({ week: null, reset: 2 }), 'Claude quota, read at <1>: the week was reset at <2>, and nothing of it was read since');
  assert.equal(first({ stale: true }),
    'Claude quota, read at <1>: 38% of the week used, 1 point of it today; reset <2>; not read since, and sessions have worked since');
  assert.equal(first({ stale: true, week: { used: 38, resets: 2, today: null } }),
    'Claude quota, read at <1>: 38% of the week used; reset <2>; not read since, and sessions have worked since');
  assert.equal(lines({ five: { used: 12, resets: 3, past: true } })[2], '5 hours: reset at <3>, and not read since');
  assert.deepEqual(quotaLines(undefined, WRITTEN), ['Claude quota: unknown']);
});
