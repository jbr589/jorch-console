// The repository scripts, run as commands on a temporary repository. Planted texts are built by joining: written whole, they
// would be findings of the real check in this very file.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const SCRIPTS = join(import.meta.dirname, '..', 'scripts');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|JORCH_|CI$)/.test(name)));

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'jorch-console-checks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'repo');
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir, env });
  execFileSync('git', ['add', '-A'], { cwd: dir, env });
  return dir;
}

function run(script, dir, extra = {}, args = []) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
    cwd: dir, env: { ...env, ...extra }, encoding: 'utf8',
  });
  return { status, output: stdout + stderr };
}

// Outside the repository, as in CI.
function terms(dir, text) {
  const file = join(dir, '..', 'terms.txt');
  writeFileSync(file, text);
  return { JORCH_PRIVATE_TERMS: file };
}

const planted = [
  ['home-path', ['cd /ho', 'me/someone/work']],
  ['home-path', ['file:///ho', 'me/someone']],
  ['home-path', ['open /Us', 'ers/someone/work']],
  ['home-path', ['cat /ro', 'ot/.profile']],
  ['home-path', ['C:\\Us', 'ers\\someone']],
  ['home-path', ['projects/-ho', 'me-someone-work']],
  ['email', ['write to some.one', '@mail.somewhere.net now']],
  ['private-host', ['ping 10.', '1.2.3']],
  ['private-host', ['ping 172.', '20.0.1']],
  ['private-host', ['ping 192.', '168.1.10:8080']],
  ['private-host', ['ping 100.', '101.1.1']],
  ['private-host', ['ping fd', '12:3456::1']],
  ['private-host', ['ssh box', '.lan']],
  ['private-host', ['https://forge', '.internal/group']],
  ['private-host', ['curl box', '.local:8080']],
  ['private-host', ['http://box', ':3000/']],
];
for (const [rule, parts] of planted) {
  test(`content: ${rule} found in "${parts.join('|')}"`, (t) => {
    const { status, output } = run('check-content.mjs', repo(t, { 'app/a.ts': `fine\n${parts.join('')}\n` }));
    assert.equal(status, 1);
    assert.match(output, new RegExp(`^app/a\\.ts:2: ${rule}$`, 'm'));
    assert.ok(!output.includes(parts.join('')), 'the text found is not printed');
  });
}

test('content: ordinary code gives no finding', (t) => {
  const { status, output } = run('check-content.mjs', repo(t, {
    'app/a.ts': [
      'npm i package@1.2.3 @scope/name@1.2.3-beta.rc', 'git clone git@github.com:group/project.git',
      'git config user.email test@example.com', 'a@jorch.test', 'systemctl status user@1000.service',
      '~/.local/state/jorch', '$HOME/work', 'join(root, "home", "x")', 'https://example.org/home/page',
      'http://127.0.0.1:80 http://localhost:80', 'config.local ?? state.internal', '.claude/settings.local.json', 'node 24.15.0.1',
    ].join('\n'),
  }));
  assert.equal(output.replace(/^check-content: .*\n/m, ''), '');
  assert.equal(status, 0);
});

test('content: a date is refused in the code, the copied content, the tests and the README', (t) => {
  const day = ['2026-', '01-02'].join('');
  const refused = ['app/a.ts', 'content/a.md', 'e2e/a.ts', 'scripts/a.mjs', 'test/a.mjs', 'README.md'];
  const { status, output } = run('check-content.mjs', repo(t, {
    ...Object.fromEntries(refused.map((file) => [file, day])), 'notes/a.md': day, [`app/${day}.md`]: '',
  }));
  assert.equal(status, 1);
  for (const file of refused) assert.ok(output.includes(`${file}:1: iso-date\n`), file);
  assert.match(output, /-02\.md:0: iso-date$/m);
  assert.match(output, / 7 findings/);
});

test('content: LICENSE is exempt from the e-mail rule only', (t) => {
  const text = `me${'@'}somewhere.net\n/ho${'me/someone'}\n`;
  const { status, output } = run('check-content.mjs', repo(t, { LICENSE: text, 'docs/LICENSE': text }));
  assert.equal(status, 1);
  assert.doesNotMatch(output, /^LICENSE:\d+: email/m);
  assert.match(output, /^LICENSE:2: home-path$/m);
  assert.match(output, /^docs\/LICENSE:1: email$/m);
});

test('content: a file not added yet and the target of a link are read', (t) => {
  const dir = repo(t, {});
  writeFileSync(join(dir, 'new.md'), `/ho${'me/someone'}`);
  symlinkSync(`/ho${'me/someone/file'}`, join(dir, 'link'));
  const { output } = run('check-content.mjs', dir);
  assert.match(output, /^new\.md:1: home-path$/m);
  assert.match(output, /^link:1: home-path$/m);
});

test('private terms: a finding gives the place, never the pattern nor the text', (t) => {
  const dir = repo(t, { 'a.md': 'one\nabout Zebrafish\n', 'docs/zebrafish.md': 'fine\nzebrafish\n' });
  const { status, output } = run('check-content.mjs', dir, terms(dir, '\r\nzebra\\p{L}+\r\n'));
  assert.equal(status, 1);
  assert.match(output, /^a\.md:2: private-term$/m);
  assert.match(output, /^\(name withheld, entry 2 of git ls-files\):0: private-term$/m);
  assert.match(output, / 3 findings, 1 private patterns/);
  assert.doesNotMatch(output, /zebra|p\{L/i);
});

test('private terms: an empty line matches nothing', (t) => {
  const dir = repo(t, { 'a.md': 'some text\n\n' });
  const { status, output } = run('check-content.mjs', dir, { CI: 'true', ...terms(dir, '\n\nabsent\n \n') });
  assert.equal(status, 0, output);
  assert.match(output, / 0 findings, 1 private patterns/);
});

test('private terms: an invalid pattern fails and is named by its line only', (t) => {
  const dir = repo(t, { 'a.md': 'fine' });
  const { status, output } = run('check-content.mjs', dir, terms(dir, 'fine too\n\nzebra(\n'));
  assert.equal(status, 1);
  assert.match(output, /invalid pattern at line 3 /);
  assert.doesNotMatch(output, /zebra/);
});

test('private terms: without the file, a failure in CI and a clear notice elsewhere', (t) => {
  const dir = repo(t, { 'a.md': 'fine' });
  const local = run('check-content.mjs', dir);
  assert.equal(local.status, 0);
  assert.match(local.output, /private terms NOT checked/);
  assert.equal(run('check-content.mjs', dir, { CI: 'true' }).status, 1);
  assert.equal(run('check-content.mjs', dir, { CI: 'true', ...terms(dir, '\n') }).status, 1, 'a file without any pattern');
  const absent = run('check-content.mjs', dir, { JORCH_PRIVATE_TERMS: join(dir, 'zebra') });
  assert.equal(absent.status, 1);
  assert.doesNotMatch(absent.output, /zebra/);
});

test('size: 2,200 lines of app, scripts and server pass, the next one is only a warning; tests and ignored files do not count', (t) => {
  const dir = repo(t, {
    '.gitignore': 'app/generated.ts\n', 'app/a.ts': '\n'.repeat(1450), 'scripts/sub/b.mjs': `${'\n'.repeat(499)}last`, 'server/c.mjs': '\n'.repeat(250),
    'app/generated.ts': '\n'.repeat(50), 'test/c.mjs': '\n'.repeat(50),
  });
  const full = run('size.mjs', dir);
  assert.equal(full.status, 0, full.output);
  assert.match(full.output, /^ +500 scripts\/sub\/b\.mjs$/m);
  assert.match(full.output, /^ +250 server\/c\.mjs$/m);
  assert.match(full.output, /^ *2200 total/m);
  writeFileSync(join(dir, 'app/d.ts'), '// one more');
  const over = run('size.mjs', dir);
  assert.equal(over.status, 0, over.output);
  assert.match(over.output, /1 lines above the ceiling, a warning only/);
});

test('size --bundle: scripts and their static imports count, lazy ones do not', (t) => {
  // Random bytes do not compress: what is planted is what is measured.
  const heavy = `//${randomBytes(150_000).toString('base64')}`;
  const page = '<link rel="modulepreload" href="a.js"><script src="main.js" type="module"></script>';
  const dir = repo(t, {
    'dist/browser/index.html': '<script src="main.js" type="module"></script>', 'dist/browser/sub/index.html': page,
    'dist/browser/main.js': 'import("./heavy.js")', 'dist/browser/a.js': 'a', 'dist/browser/heavy.js': heavy,
  });
  const light = run('size.mjs', dir, {}, ['--bundle']);
  assert.equal(light.status, 0, light.output);
  assert.match(light.output, /in 2 files \(sub\/index\.html\)/);
  for (const code of ['import{a}from"./heavy.js";', 'import"./heavy.js";']) {
    writeFileSync(join(dir, 'dist/browser/a.js'), code);
    const red = run('size.mjs', dir, {}, ['--bundle']);
    assert.equal(red.status, 1, code);
    assert.match(red.output, /bytes above the ceiling/);
  }
});

test('size --bundle: pages without any script fail', (t) => {
  const { status, output } = run('size.mjs', repo(t, { 'dist/browser/index.html': '<p>x</p>' }), {}, ['--bundle']);
  assert.notEqual(status, 0);
  assert.match(output, /no script found/);
});

test('preview: serves the built folder on the loopback address and nothing outside it', async (t) => {
  const dir = repo(t, { 'dist/browser/index.html': 'home', 'dist/browser/a/index.html': 'page a', 'dist/browser-other/x.txt': 'no', 'x.txt': 'no' });
  const server = spawn(process.execPath, [join(SCRIPTS, 'serve.mjs')], { cwd: dir, env: { ...env, PORT: '0' } });
  t.after(() => server.kill());
  const [line] = await once(server.stdout, 'data');
  const [, port] = String(line).match(/http:\/\/127\.0\.0\.1:(\d+)\//);
  // The path is sent as written: a client such as fetch would resolve `..` before the server sees it.
  const ask = (path) => new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; }).on('end', () => resolve([response.statusCode, body]));
    }).on('error', reject);
  });
  assert.deepEqual(await ask('/?q=1'), [200, 'home']);
  assert.deepEqual(await ask('/a'), [200, 'page a']);
  assert.equal((await ask('/absent'))[0], 404);
  assert.equal((await ask('/%'))[0], 400);
  for (const path of ['/../../x.txt', '/%2e%2e%2f%2e%2e%2fx.txt', '/..%2fbrowser-other/x.txt']) {
    assert.deepEqual(await ask(path), [403, 'forbidden'], path);
  }
});
