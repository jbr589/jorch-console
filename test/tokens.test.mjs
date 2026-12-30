// Contrast of the tokens of app/styles.css (WCAG 2 relative luminance): text at 4.5:1 at least, the signs that carry a state or
// the focus at 3:1 at least, in both themes. And the size of --fs-xs, which the links of the views take on a narrow screen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const css = readFileSync(join(import.meta.dirname, '..', 'app', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function colours(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `no block ${selector}`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\b/gi)].map(([, name, value]) => [name, value]));
}

const light = colours(':root');
const dark = colours(':root[data-theme="dark"]');

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((u) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const STATES = ['working', 'awaiting-ci', 'blocked', 'awaiting-close', 'done', 'failed', 'idle', 'stopped', 'closed', 'unknown'];
const SURFACES = ['bg', 'surface', 'surface-2'];

const text = [
  ...[...SURFACES, 'surface-3'].flatMap((ground) => [['text', ground], ['text-muted', ground]]),
  ...SURFACES.map((ground) => ['text-faint', ground]),
  ...STATES.flatMap((state) => [...SURFACES, `st-${state}-bg`].map((ground) => [`st-${state}`, ground])),
  ...STATES.map((state) => ['text-muted', `st-${state}-bg`]),
  ...['accent-soft', 'surface', 'bg'].map((ground) => ['accent-text', ground]),
  ['accent-ink', 'accent'],
  ['surface', 'text'],
];
const signs = [
  ...STATES.flatMap((state) => [...SURFACES, `st-${state}-bg`].map((ground) => [`st-${state}`, ground])),
  ...[...SURFACES, 'accent-soft'].map((ground) => ['accent', ground]),
];

test('the dark theme redefines every colour of the light one', () => {
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
});

for (const [theme, tokens] of Object.entries({ light, dark })) {
  for (const [kind, floor, pairs] of [['text', 4.5, text], ['state sign', 3, signs]]) {
    test(`${theme}: ${kind} at ${floor}:1 at least`, () => {
      const low = pairs.flatMap(([ink, ground]) => {
        assert.ok(tokens[ink] && tokens[ground], `unknown token in --${ink} on --${ground}`);
        const value = ratio(tokens[ink], tokens[ground]);
        // Floored: 4.496 must not read as 4.50.
        return value >= floor ? [] : [`--${ink} on --${ground}: ${(Math.floor(value * 100) / 100).toFixed(2)}`];
      });
      assert.deepEqual(low, []);
    });
  }
}

test('under 480 px, the links of the views take --fs-xs, which is 13 px', () => {
  const bar = readFileSync(join(import.meta.dirname, '..', 'app', 'shell', 'top-bar.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const narrow = [...bar.matchAll(/@media\s*\(\s*width\s*<\s*480px\s*\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(([, rules]) => rules).join(' ');
  const links = [...narrow.matchAll(/\bnav a\s*\{([^}]*)\}/g)].map(([, body]) => body).join(';');
  assert.deepEqual([...links.matchAll(/(?<![\w-])font-size\s*:\s*([^;]+?)\s*(?=;|$)/g)].map(([, value]) => value), ['var(--fs-xs)']);
  assert.deepEqual([...css.matchAll(/--fs-xs\s*:\s*([^;}]+?)\s*[;}]/g)].map(([, value]) => value), ['.8125rem']);
});
