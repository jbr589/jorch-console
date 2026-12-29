// Shared by the judges: the pages, widths and themes they cover, and how a page is opened and watched.
import { Page, expect } from '@playwright/test';

export const PAGES: readonly { path: string; title: string; heading: string; live?: true }[] = [
  { path: '/', title: 'jorch console', heading: 'jorch concepts' },
  { path: '/concepts/session', title: 'Session · jorch console', heading: 'Session' },
  { path: '/concepts/gate', title: 'Gate · jorch console', heading: 'Gate' },
  { path: '/concepts/integration', title: 'Integration · jorch console', heading: 'Integration' },
  { path: '/no-such-page', title: 'Page not found · jorch console', heading: 'Page not found' },
  // Opened through the server of the console (support/live.ts).
  { path: '/sessions', title: 'Sessions · jorch console', heading: 'Sessions', live: true },
  // The live run of the registry of the fixture.
  { path: '/sessions/S2', title: 'S2 · jorch console', heading: 'S2 RUN-S2', live: true },
  { path: '/plans', title: 'Plans · jorch console', heading: 'Plans', live: true },
  { path: '/ideas', title: 'Ideas · jorch console', heading: 'Ideas', live: true },
  { path: '/costs', title: 'Costs · jorch console', heading: 'Costs', live: true },
];
export const SIZES = [{ width: 1440, height: 900 }, { width: 800, height: 900 }, { width: 390, height: 844 }] as const;
export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];

/** The address of a page: a live one is on the server of the console, the others on the preview. */
export const at = ({ path, live }: (typeof PAGES)[number], server: { url: string }) => (live ? server.url + path : path);

export const connection = (page: Page) => page.locator('jc-connection [data-state-pill]');

/** Opens the built page with `theme` already stored, as a reader who chose it once. */
export async function open(page: Page, path: string, theme: Theme): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem('jc.theme', value), theme);
  // The feed of a live page stays open for ever: the network is never idle there, its first message is waited for instead.
  const { pathname } = new URL(path, 'http://site');
  const live = pathname.startsWith('/sessions') || pathname === '/plans' || pathname === '/ideas' || pathname === '/costs';
  await page.goto(path, { waitUntil: live ? 'load' : 'networkidle' });
  if (live) await expect(connection(page)).toContainText('Live');
  // The page of a run is read apart from the feed.
  if (pathname.startsWith('/sessions/')) await expect(page.getByRole('heading', { name: 'Closure' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

export const settingsButton = (page: Page) => page.getByRole('button', { name: 'Display settings' });

export async function openSettings(page: Page): Promise<void> {
  await settingsButton(page).click();
  await expect(page.getByRole('group', { name: 'Theme' })).toBeVisible();
}

/** Collects, from now on, the errors of the console and the hosts asked. */
export function watch(page: Page): { errors: string[]; hosts: Set<string> } {
  const seen = { errors: [] as string[], hosts: new Set<string>() };
  page.on('console', (message) => {
    // The browser reports the 404 status of an unknown address itself: that one is the expected answer.
    const expected = message.location().url.endsWith('/no-such-page') && /status of 404/.test(message.text());
    if (message.type() === 'error' && !expected) seen.errors.push(message.text());
  });
  page.on('pageerror', (error) => seen.errors.push(error.message));
  page.on('request', (request) => {
    if (/^(https?|wss?):/.test(request.url())) seen.hosts.add(new URL(request.url()).hostname);
  });
  return seen;
}

/** The fixed bar: where its bottom edge is, and its height. */
export const barBox = (page: Page): Promise<{ top: number; bottom: number; height: number }> =>
  page.locator('header').evaluate((bar) => {
    const { top, bottom, height } = bar.getBoundingClientRect();
    return { top, bottom, height };
  });

/** Collects, from now on, each answer of the reads under `path`: its status, its `ETag` and the value that the page has sent. */
export function answersOf(page: Page, path: string) {
  const seen: { path: string; sent: string | undefined; status: number; etag: string | undefined }[] = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (!pathname.startsWith(path)) return;
    const sent = response.request().headers()['if-none-match'];
    seen.push({ path: pathname, sent, status: response.status(), etag: response.headers()['etag'] });
  });
  return seen;
}

/** Records, in the page to be opened, the feeds made, the data of their messages, and after how many of them each `fetch` was asked. */
export const listen = (page: Page) => page.addInitScript(() => {
  const heard: string[] = [];
  const reads: { path: string; after: number }[] = [];
  const ask = window.fetch;
  Object.assign(window, {
    heard,
    reads,
    feeds: 0,
    EventSource: class extends EventSource {
      constructor(url: string) {
        super(url);
        (window as unknown as { feeds: number }).feeds += 1;
        this.addEventListener('message', ({ data }) => heard.push(data));
      }
    },
    fetch: (...args: Parameters<typeof fetch>) => {
      reads.push({ path: new URL(String(args[0]), location.href).pathname, after: heard.length });
      return ask(...args);
    },
  });
});
export const messages = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard);

/**
 * Waits for two more messages of the feed: each one is followed by one read, answered 304, and nothing is written in the page
 * but on the line of the connection. `listen` has to be called before the page is opened.
 */
export async function twoUnchanged(page: Page, seen: ReturnType<typeof answersOf>): Promise<void> {
  await expect.poll(() => seen.filter((one) => one.status === 304).length, { timeout: 20_000 }).toBeGreaterThan(0);
  await page.evaluate(() => {
    const written: Node[] = [];
    Object.assign(window, { written });
    new MutationObserver((records) => written.push(...records.map((record) => record.target)
      .filter((node) => !(node instanceof Element ? node : node.parentElement)!.closest('jc-connection'))))
      .observe(document.querySelector('#content')!, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const from = seen.length;
  // The next message, and the one after it. Each is judged once the following one is there: none of its reads is still to be asked.
  const next = (await messages(page)).length + 1;
  await expect.poll(async () => (await messages(page)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(next + 2);
  const reads = await page.evaluate(() => (window as unknown as { reads: { path: string; after: number }[] }).reads);
  expect(reads.filter(({ path, after }) => path === seen[0].path && after >= next && after < next + 2).map(({ after }) => after))
    .toEqual([next, next + 1]);
  const { etag } = seen.find((one) => one.status === 200)!;
  expect(seen.slice(from).map(({ status, sent }) => [status, sent])).toEqual(seen.slice(from).map(() => [304, etag]));
  expect(await page.evaluate(() => (window as unknown as { written: Node[] }).written.length)).toBe(0);
}
