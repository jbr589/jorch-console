// jorch upgrades the registry while the console runs: a page opened on a former schema goes on with the last one.
import { expect } from '@playwright/test';
import { addGate, addHandover, addSession, upgrade } from '../test/support/registry.mjs';
import { test } from './support/live';
import { open } from './support/site';

for (const from of [2, 3, 4, 5, 6, 7, 8, 9]) {
  test.describe(`from schema ${from}`, () => {
    test.use({ schema: from });

    test('D3: a registry upgraded to schema 10 under an open page shows what is written after it, live all along', async ({ page, live }) => {
      // Every message of the feed, from the first one, and every loss of it.
      await page.addInitScript(() => {
        const seen: string[] = [];
        Object.assign(window, {
          seen,
          EventSource: class extends EventSource {
            constructor(url: string) {
              super(url);
              this.addEventListener('message', ({ data }) => seen.push(JSON.parse(data).status));
              this.addEventListener('error', () => seen.push('lost'));
            }
          },
        });
      });
      const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
      await open(page, `${live.url}/sessions`, 'dark');
      const waiting = page.getByRole('region', { name: /^Waiting for you:/ });
      await expect(waiting).toContainText('Nothing waits for you.');

      upgrade(live.registry, from);
      const before = (await seen()).length;
      await expect.poll(async () => (await seen()).length, { timeout: 10_000 }).toBeGreaterThan(before);
      // A gate of the type that schema 2 refuses, with a question of several lines.
      const question = 'Hold every merge of the orchard until Friday?\nThe press is being cleaned.\nNothing else changes.';
      addGate(live.registry, 'S2', { plan: 1, type: 'instruction', target: 'all', question });
      await expect(waiting.getByRole('heading', { level: 3 })).toContainText(/asks you\s*\?instruction/);
      await expect(waiting.locator('p.text')).toHaveText(question, { useInnerText: true });

      live.registry.exec("UPDATE gate SET state = 'decided', answer = 'Whip', tool_use = 'call-1'");
      await expect(waiting).toContainText('Nothing waits for you.');
      // The list of before the upgrade is still there: the page was not loaded again.
      // And so does a handover, which schema 5 has, and those after it.
      addSession(live.registry, 'S3');
      addHandover(live.registry, 'S2', 'S3');
      await expect(page.getByRole('region', { name: /^Working:/ })).toContainText('Handover in progress: S3 is to relieve S2');
      const messages = await seen();
      expect(messages.length).toBeGreaterThan(before + 1);
      expect([...new Set(messages)]).toEqual(['live']);
    });
  });
}
