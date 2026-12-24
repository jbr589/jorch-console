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
  const live = pathname.startsWith('/sessions') || pathname === '/plans';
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
