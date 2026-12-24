// Every page, width and theme passes axe without a violation, the settings row closed then open.
import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './support/live';
import { PAGES, SIZES, THEMES, at, open, openSettings } from './support/site';

for (const theme of THEMES) {
  for (const size of SIZES) {
    test.describe(`${theme} at ${size.width}`, () => {
      test.use({ viewport: size });

      for (const entry of PAGES) {
        test(`axe: ${entry.path}`, async ({ page, live }) => {
          // The cast: axe declares its `page` from a second copy of playwright-core (a patch apart), same object at run time.
          const violations = async () => (await new AxeBuilder({ page: page as never }).analyze()).violations
            .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
          await open(page, at(entry, live), theme);
          expect(await violations()).toEqual([]);
          await openSettings(page);
          expect(await violations()).toEqual([]);
          // The skip link is only drawn once focused.
          await page.getByRole('link', { name: 'Skip to content' }).focus();
          expect(await violations()).toEqual([]);
        });
      }
    });
  }
}
