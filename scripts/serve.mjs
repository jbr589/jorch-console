// Local preview of the built site, on the loopback address only: node scripts/serve.mjs (PORT, 4173 by default).
// How it listens and answers a file is also that of the server of the console, which imports it: importing starts nothing.
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

export const ROOT = resolve('dist/browser');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

export function reply(response, status, body, type = TYPES['.txt']) {
  response.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff' });
  response.end(body);
}

// `shell`, a pattern of the paths that only the application knows, has them answered with its empty page.
export async function answer(request, response, shell) {
  let path;
  try {
    path = decodeURIComponent(request.url.split('?')[0]);
  } catch {
    return reply(response, 400, 'bad request');
  }
  let file = join(ROOT, path);
  // Checked on the decoded and joined path: `..` can arrive encoded.
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return reply(response, 403, 'forbidden');
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    reply(response, 200, await readFile(file), TYPES[extname(file)] ?? 'application/octet-stream');
  } catch {
    for (const name of shell?.test(path) ? ['index.csr.html', 'index.html'] : []) {
      try {
        return reply(response, 200, await readFile(join(ROOT, name)), TYPES['.html']);
      } catch {
        // The next one.
      }
    }
    // The pre-rendered page of unknown addresses, as a static host gives it.
    try {
      reply(response, 404, await readFile(join(ROOT, '404', 'index.html')), TYPES['.html']);
    } catch {
      reply(response, 404, 'not found');
    }
  }
}

// On PORT, else on `usual`. A port that cannot be had ends the process: `command` is what starts it on another one.
export async function listen(server, name, usual, command) {
  const asked = Number(process.env.PORT ?? usual);
  try {
    await once(server.listen(asked, '127.0.0.1'), 'listening');
  } catch ({ code, message }) {
    const taken = `the port ${asked} is already in use. Choose another one, as in: PORT=${asked + 1} ${command}`;
    console.error(`${name}: ${code === 'EADDRINUSE' ? taken : message}`);
    process.exit(1);
  }
  const { address, port } = server.address();
  console.log(`${name}: http://${address}:${port}/`);
}

if (import.meta.main) {
  await listen(createServer((request, response) => answer(request, response)), 'preview', 4173, 'npm run preview');
}
