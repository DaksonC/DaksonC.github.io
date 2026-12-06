/**
 * Serves the static site (repo root) for local tests of the chat against `wrangler dev --env local`.
 *
 *   npm run site:local                      # http://localhost:5500, API at http://localhost:8787
 *   npm run site:local -- --port 5501 --api http://localhost:8788
 *
 * The HTML files are never changed on disk. On the fly, for local testing only, it adds the local API origin to
 * connect-src of the page's CSP and a <meta name="jarvis-dev-api"> that jarvis.js honors on localhost only.
 * The rest of the CSP is untouched, so violations show up in the console exactly as in production.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devHtml } from './lib/site.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1]!;
};
const port = Number(arg('port', '5500'));
const api = new URL(arg('api', 'http://localhost:8787')).origin;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT + sep) || file.includes(`${sep}.`) || file.includes(`${sep}node_modules${sep}`)) {
      res.writeHead(403).end();
      return;
    }
    if ((await stat(file)).isDirectory()) {
      res.writeHead(301, { Location: `${path}/` }).end();
      return;
    }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    let body: Buffer | string = await readFile(file);
    if (type.startsWith('text/html')) body = devHtml(body.toString('utf8'), api);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  }
}).listen(port, 'localhost', () => {
  console.log(`site: http://localhost:${port}/ (EN) and http://localhost:${port}/pt/ (PT), chat API ${api}`);
});
