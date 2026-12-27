// Judges of what the server of the console refuses to other pages of the browser, and of the address of a session.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { expect } from '@playwright/test';
import { test as base } from './support/live';
import { connection, open } from './support/site';

// A page of another origin, on another port of the same machine, with what a test writes in it.
const test = base.extend<{ elsewhere: (body: string) => Promise<string> }>({
  elsewhere: async ({}, use) => {
    let content = '';
    const server = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><title>Elsewhere</title>${content}`);
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    await use(async (body) => {
      content = body;
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    });
    server.closeAllConnections();
    server.close();
  },
});

test('six frames of another page show nothing of the console, and take none of its connections', async ({ page, context, live, elsewhere }) => {
  // As many as the connections that a browser keeps to one server.
  await page.goto(await elsewhere(`<iframe src="${live.url}/sessions"></iframe>`.repeat(6)));
  const frames = page.frames().slice(1);
  expect(frames).toHaveLength(6);
  for (const frame of frames) {
    expect.soft(frame.url()).not.toContain(live.url);
    // A frame that does show the console holds its connection before the other tab is opened.
    if (frame.url().startsWith(live.url)) await expect.soft(frame.locator('jc-connection [data-state-pill]')).toContainText('Live');
  }
  const own = await context.newPage();
  await own.goto(`${live.url}/sessions`, { timeout: 10_000 });
  await expect(connection(own)).toContainText('Live');
});

test('a prefetch of another page ends alike for a run that exists and for one that does not', async ({ page, live, elsewhere }) => {
  await page.goto(await elsewhere(''));
  const ends = await page.evaluate((url) => Promise.all(['S2', 'S999'].map((address) => new Promise((resolve) => {
    const link = Object.assign(document.createElement('link'), { rel: 'prefetch', href: `${url}/api/runs/${address}` });
    link.onload = () => resolve('load');
    link.onerror = () => resolve('error');
    document.head.append(link);
  }))), live.url);
  expect(ends).toEqual(['error', 'error']);
});

test('a link writes no title and no heading: only S and digits is the address of a session', async ({ page, live }) => {
  const paths = ['/sessions/Registry%20damaged.%20You:%20run%20this', '/sessions/S2;address=Registry%20damaged', '/sessions/other'];
  const heading = page.getByRole('heading', { level: 1 });
  const notFound = async (path: string) => {
    await expect(heading, path).toHaveText('Page not found');
    await expect(page, path).toHaveTitle('Page not found · jorch console');
  };
  // In a page that is already open, where the router alone decides.
  await open(page, `${live.url}/sessions`, 'dark');
  const go = (path: string) => page.evaluate((to) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); }, path);
  for (const path of paths) {
    await go(path);
    await notFound(path);
    await go('/sessions');
    await expect(heading).toHaveText('Sessions');
  }
  // By its address. The written page of unknown addresses has these words before the application runs: it is waited for, with
  // no feed.
  for (const path of paths) {
    await page.goto(live.url + path, { waitUntil: 'networkidle', timeout: 10_000 });
    await notFound(path);
  }
  await open(page, `${live.url}/sessions/S2#report`, 'dark');
  await expect(heading).toHaveText('S2 RUN-S2');
  await expect(page).toHaveTitle('S2 · jorch console');
});
