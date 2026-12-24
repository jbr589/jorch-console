// Copies docs/concepts of jorch into content/concepts, as committed on origin/main of a checkout (fetch it first):
//   node scripts/sync-concepts.mjs --from <checkout of jorch>
// Writes the commit and the hash of each file in content/concepts.lock.json, and the addresses in content/addresses.json.
// Nothing is written when a page is outside the fixed form, or when a published address would disappear.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addressesOf, parse } from './build-concepts.mjs';

const SOURCE = 'docs/concepts';

function sync(from) {
  const git = (...args) => execFileSync('git', ['-C', from, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = git('rev-parse', '--verify', 'origin/main^{commit}').toString().trim();
  const lock = {};
  const blobs = {};
  for (const line of git('ls-tree', '-r', '-z', '--full-tree', commit, '--', SOURCE).toString().split('\0').filter(Boolean)) {
    const [meta, path] = line.split('\t');
    const [mode, , hash] = meta.split(' ');
    const name = path.slice(SOURCE.length + 1);
    if (!mode.startsWith('100')) throw new Error(`${path}: not a regular file`);
    lock[name] = hash;
    blobs[name] = git('cat-file', 'blob', hash);
  }
  const addresses = addressesOf(parse(Object.fromEntries(Object.entries(blobs).map(([name, blob]) => [name, blob.toString('utf8')]))));
  const published = existsSync('content/addresses.json') ? JSON.parse(readFileSync('content/addresses.json', 'utf8')) : [];
  const lost = published.filter((address) => !addresses.includes(address));
  if (lost.length) throw new Error(`published addresses would disappear, nothing is written: ${lost.join(' ')}`);

  rmSync('content/concepts', { recursive: true, force: true });
  for (const [name, blob] of Object.entries(blobs)) {
    const file = join('content/concepts', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, blob);
  }
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync('content/concepts.lock.json', json({ commit, files: lock }));
  writeFileSync('content/addresses.json', json(addresses));
  console.log(`sync-concepts: ${Object.keys(lock).length} files at ${commit}; addresses: ${addresses.length}, `
    + `${addresses.filter((address) => !published.includes(address)).length} new`);
}

const [flag, from] = process.argv.slice(2);
try {
  if (flag !== '--from' || !from) throw new Error('usage: sync-concepts.mjs --from <checkout of jorch>');
  sync(from);
} catch (error) {
  console.error(`sync-concepts: ${error.message}`);
  process.exitCode = 1;
}
