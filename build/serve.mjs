// A tiny static server for dist/, mounted at BASE_PATH. Local development only.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mimeFor } from '../src/core/values.js';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const BASE = process.env.BASE_PATH || '/tools/blade/';
const PORT = Number(process.env.PORT || 4188);

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!pathname.startsWith(BASE)) { res.writeHead(302, { location: BASE }).end(); return; }
  let file = normalize(join(DIST, decodeURIComponent(pathname.slice(BASE.length))));
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  try {
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith('/')) { res.writeHead(301, { location: `${pathname}/` }).end(); return; }
      file = join(file, 'index.html');
    }
    const body = await readFile(file);
    const type = extname(file) === '.webmanifest' ? 'application/manifest+json' : mimeFor(file);
    res.writeHead(200, { 'content-type': /^text|json|javascript/.test(type) ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(join(DIST, '404.html')).catch(() => 'Not found'));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}${BASE}`));
