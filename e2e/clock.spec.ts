// The clock of the browser is not that of the machine of jorch: times and durations go by the server.
import { Page, expect } from '@playwright/test';
import { addEvent, addGate, addPlan, addRun, addSession, dead, empty, liveRun } from '../test/support/registry.mjs';
import { time } from '../app/live/time';
import { Live, test } from './support/live';
import { connection, open } from './support/site';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** What follows a time or names the oldest one, but for the durations since the days of the made-up past. */
const AGO = /(?:less than 1 min|(?:\d+ h )?\d+ min) ago/g;

/**
 * One gate, one stuck session, one at work and one at rest, all of 30 minutes and some seconds ago: the text stays the same for
 * as long as a test reads it, also a minute later.
 */
function write(registry: unknown, at: number) {
  empty(registry); // of the run that the fixture has written
  liveRun(registry, { session: { turn: 0, turn_at: at } });
  addGate(registry, 'S2', { plan: 1, asked_at: at });
  addEvent(registry, at, 'S1', 'launch', 'S2');
  // The orchestrator too: its row is written by the fixture, with a sign of life of now.
  (registry as Live['registry']).exec(`UPDATE session SET turn_at = ${at}`);
  for (const [id, row] of [[3, { process: dead() }], [4, {}]] as const) {
    addPlan(registry, id, `plan-${id}`);
    addSession(registry, `S${id}`, { turn_at: at, ...row });
    addRun(registry, `S${id}`, id);
  }
}

/** Opens `/sessions` with a browser whose clock is `off` from that of the server. */
async function show(page: Page, live: Live, off: number) {
  const at = Math.round(Date.now() - 30.25 * MINUTE);
  write(live.registry, at);
  await page.clock.install({ time: Date.now() + off });
  await open(page, `${live.url}/sessions`, 'dark');
  return at;
}

/** The oldest question and signs of life, and each entry with a time of `write`, say `minutes`: no duration says another. */
async function ago(page: Page, minutes: number) {
  const content = page.locator('#content');
  for (const words of ['Oldest question', 'Oldest sign of life']) await expect(content).toContainText(`${words}: ${minutes} min ago.`);
  await expect(content).toContainText(`Asked: `);
  const all = (await content.innerText()).match(AGO)!;
  expect(all.length).toBeGreaterThanOrEqual(6);
  expect(new Set(all)).toEqual(new Set([`${minutes} min ago`]));
}

for (const [word, off] of [['late', -45 * MINUTE], ['early', 45 * MINUTE]] as const) {
  test(`D1: a browser 45 minutes ${word} has the durations of one on time, between two messages and once the server has stopped`, async ({ page, live }) => {
    await show(page, live, off);
    await ago(page, 30);
    // Between two messages: the server says nothing, and the page goes on by its own clock.
    live.server().kill('SIGSTOP');
    await page.clock.fastForward(7000);
    await expect(connection(page)).toContainText('Live');
    await ago(page, 30);
    await live.stop();
    await expect(connection(page)).toContainText('Disconnected');
    await page.clock.fastForward(MINUTE);
    await ago(page, 31);
  });
}

// Three days off, so that the day of the browser is never that of the server.
for (const [word, off] of [['late', -3 * DAY], ['early', 3 * DAY]] as const) {
  test(`D1: a browser 3 days ${word} writes the date before a time as one on time, on Sessions and on the page of a run`, async ({ page, live }) => {
    const at = await show(page, live, off);
    const content = page.locator('#content');
    const asked = () => expect(content).toContainText(`Asked: ${time(at)}, `);
    await asked();
    await ago(page, 30);
    await page.getByRole('link', { name: 'S2 RUN-S2' }).first().click();
    await expect(page.getByRole('heading', { name: 'Closure' })).toBeVisible();
    // The launch, and its event, which keeps the seconds.
    const run = async () => {
      await expect(content).toContainText(`Launched: ${time(at)}`);
      await expect(content).toContainText(`${time(at, Date.now(), true)} S1 launch S2`);
    };
    await run();
    await live.stop();
    await expect(connection(page)).toContainText('Disconnected');
    await page.clock.fastForward(MINUTE);
    await run();
    await expect(page.locator('jc-connection p')).toContainText(/Last read: \d\d:\d\d:\d\d /);
  });
}

test('D1: a message without the time, from a server of before, leaves the clock of the browser', async ({ page, live }) => {
  const message = { site: null, status: 'live', readAt: Date.now(), schema: null };
  await page.route('**/api/overview?changes', (route) => route.fulfill({
    contentType: 'text/event-stream', body: `data: ${JSON.stringify(message)}\n\n`,
  }));
  await page.goto(`${live.url}/sessions`);
  await expect(page.locator('jc-connection p')).toContainText(`Last read: ${time(message.readAt, Date.now(), true)} `);
});

test('D4: a time has no seconds, but for that of the last read', async ({ page, live }) => {
  const at = await show(page, live, 0);
  const content = page.locator('#content');
  await expect(content).toContainText(/\d\d:\d\d, 30 min ago\./);
  await expect(content).toContainText(`Asked: ${time(at)}, `);
  expect((await content.innerText()).replace(/Last read: [\d:]+/, '')).not.toMatch(/\d\d:\d\d:\d\d/);
  await expect(page.locator('jc-connection p')).toContainText(/Last read: \d\d:\d\d:\d\d\s*$/);
});
