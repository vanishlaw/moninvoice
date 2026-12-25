// Serves dist/ the way GitHub Pages does, with test IDs in place of placeholders.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

export const BASE = '/moninvoice/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

// Stands in for Android: a share arrives as this kind of form post.
const SHARE_PAGE = `<!doctype html><form method="post" enctype="multipart/form-data" action="./share-target">
<input name="title"><input name="text"><input name="url"><input type="file" name="files" multiple><button>Share</button></form>`;

export function startServer(port = 0) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === `${BASE}__share.html`) {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(SHARE_PAGE);
      return;
    }
    if (request.method !== 'GET' || !path.startsWith(BASE)) {
      response.writeHead(request.method === 'GET' ? 404 : 405).end();
      return;
    }
    const file = normalize(path.slice(BASE.length) || 'index.html');
    try {
      let body = await readFile(join('dist', file));
      if (extname(file) === '.js') {
        body = body
          .toString()
          .replaceAll('YOUR-CLIENT-ID', '11111111-1111-4111-8111-111111111111')
          .replaceAll('YOUR-TENANT-ID', '22222222-2222-4222-8222-222222222222');
      }
      response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) =>
    server.listen(port, 'localhost', () =>
      resolve({ server, url: `http://localhost:${server.address().port}${BASE}` }),
    ),
  );
}

if (process.argv[1] === import.meta.filename) console.log((await startServer(Number(process.argv[2]))).url);
