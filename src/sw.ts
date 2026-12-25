/// <reference lib="webworker" />
/**
 * Service worker: keeps the app shell for offline use and receives files from
 * Android's share sheet. vite.config.ts builds it into dist/sw.js.
 */
import { addToInbox, type InboxItem } from './lib/db';
import { linkFileText } from './lib/files';

declare const self: ServiceWorkerGlobalScope;
/** Filled in at build time. */
declare const __SHELL_FILES__: string[];
declare const __SHELL_VERSION__: string;

const CACHE = `moninvoice-${__SHELL_VERSION__}`;
const SCOPE = self.registration.scope;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const urls = ['./', ...__SHELL_FILES__];
      await cache.addAll(urls.map((url) => new Request(new URL(url, SCOPE), { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((key) => key.startsWith('moninvoice-') && key !== CACHE);
      await Promise.all(old.map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (!url.href.startsWith(SCOPE)) return;
  const path = url.href.slice(SCOPE.length).split(/[?#]/)[0];

  if (path === 'share-target' && request.method === 'POST') {
    event.respondWith(receiveShare(request));
  } else if (request.method === 'GET') {
    event.respondWith(fromCache(request, path));
  }
});

async function fromCache(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(new URL(path || './', SCOPE));
  return cached ?? fetch(request);
}

async function receiveShare(request: Request): Promise<Response> {
  try {
    const form = await request.formData();
    const items: InboxItem[] = [];
    const addedAt = Date.now();
    for (const file of form.getAll('files')) {
      if (typeof file === 'string' || (file.size === 0 && !file.name)) continue;
      items.push({
        source: 'share',
        name: file.name,
        type: file.type,
        blob: new Blob([await file.arrayBuffer()], { type: file.type }),
        addedAt,
      });
    }
    const field = (name: string) => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const text = linkFileText({ title: field('title'), text: field('text'), url: field('url') });
    if (text) {
      items.push({
        source: 'share',
        isLink: true,
        name: 'link.txt',
        type: 'text/plain',
        blob: new Blob([text], { type: 'text/plain' }),
        addedAt,
      });
    }
    await addToInbox(items);
    return Response.redirect(new URL(items.length ? './?shared=1' : './?shared=empty', SCOPE).href, 303);
  } catch (error) {
    console.error('Share failed', error);
    return Response.redirect(new URL('./?shared=error', SCOPE).href, 303);
  }
}
