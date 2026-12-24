// Two ceilings, run from the root of the repository (npm does it). Without argument: the physical lines of app/**,
// scripts/** and server/**, comments included, files ignored by git (generated ones) excluded. With --bundle, after a build:
// the initial JavaScript of the heaviest page, compressed.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LINE_CEILING = 2200;
const BYTE_CEILING = 120_000;
const SITE = 'dist/browser';

function lines() {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'app', 'scripts', 'server'];
  const listed = execFileSync('git', args, { encoding: 'utf8' });
  let total = 0;
  for (const file of [...new Set(listed.split('\0').filter(Boolean))].sort()) {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const parts = readFileSync(file, 'utf8').split('\n');
    const count = parts.length - (parts.at(-1) === '' ? 1 : 0);
    total += count;
    console.log(`${String(count).padStart(5)} ${file}`);
  }
  console.log(`${String(total).padStart(5)} total, ceiling ${LINE_CEILING}`);
  return total - LINE_CEILING;
}

// The scripts a page loads before any interaction: those it names and those they import statically (never `import()`).
function initialScripts(html) {
  const files = new Set([...html.matchAll(/<(?:script[^>]*\ssrc|link rel="modulepreload"[^>]*\shref)="\/?([^"]+\.js)"/g)].map((m) => m[1]));
  for (const file of files) {
    const code = readFileSync(`${SITE}/${file}`, 'utf8');
    for (const match of code.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) files.add(match[1]);
  }
  return files;
}

function bundle() {
  const pages = readdirSync(SITE, { recursive: true }).filter((file) => file.endsWith('.html') && !file.endsWith('.csr.html'));
  const sizes = pages.map((page) => {
    const scripts = [...initialScripts(readFileSync(`${SITE}/${page}`, 'utf8'))];
    return { page, scripts: scripts.length, bytes: scripts.reduce((sum, file) => sum + gzipSync(readFileSync(`${SITE}/${file}`)).length, 0) };
  });
  const heaviest = sizes.sort((a, b) => b.bytes - a.bytes)[0];
  // No script found would pass for a very light one.
  if (!heaviest?.bytes) throw new Error(`no script found in the pages of ${SITE}`);
  console.log(`initial JavaScript, gzip: ${heaviest.bytes} bytes in ${heaviest.scripts} files (${heaviest.page}), ceiling ${BYTE_CEILING}`);
  return heaviest.bytes - BYTE_CEILING;
}

// Too many lines is a warning, too many bytes is a failure.
const heavy = process.argv[2] === '--bundle';
const excess = heavy ? bundle() : lines();
if (excess > 0) {
  console.error(`size: ${excess} ${heavy ? 'bytes above the ceiling' : 'lines above the ceiling, a warning only'}`);
  if (heavy) process.exitCode = 1;
}
