// The version of a release is said in four places, which agree whatever it is.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('release D7: package.json, its lock, the clone of the README and the section of the changelog say one version', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version], [version, version]);
  assert.deepEqual([...read('README.md').matchAll(/git clone --branch v(\S+)/g)].map((found) => found[1]), [version]);
  // Not the first section: a later version under work may be above.
  const section = read('CHANGELOG.md').split(/^## /m).find((part) => part.startsWith(`[${version}]\n`));
  assert.ok(section, `CHANGELOG.md has a section [${version}]`);
  assert.doesNotMatch(section, /not released yet/i);
});
