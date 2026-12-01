// Blade's service worker. The build prepends: BASE, VERSION, SHELL (needed to start) and
// EXTRA (every other script, codec and dictionary, fetched on demand or by "Save for offline").
/* global BASE, VERSION, SHELL, EXTRA */
const CACHE = `blade-${VERSION}`;
const absolute = (p) => new URL(p, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(absolute));
    // Someone who saved everything keeps everything across updates.
    for (const name of await caches.keys()) {
      if (name.startsWith('blade-') && name !== CACHE && await (await caches.open(name)).match(absolute('__saved_all__'))) {
        await saveAll(cache).catch(() => {});
        break;
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('blade-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function saveAll(cache) {
  const queue = EXTRA.map(absolute);
  let failed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      if (await cache.match(next)) continue;
      try { await cache.add(next); } catch { failed++; }
    }
  }));
  if (failed) throw new Error(`${failed} files failed`);
  await cache.put(absolute('__saved_all__'), new Response('1'));
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'precache-all') return;
  event.waitUntil(caches.open(CACHE).then(saveAll).then(
    () => event.source?.postMessage({ type: 'offline-ready' }),
    () => event.source?.postMessage({ type: 'offline-failed' })));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;

  if (request.mode === 'navigate') {
    // Pages come from the network when possible (fresh titles and builds). Offline, any page is the
    // shell: the app reads the address and shows the right tool.
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        return (await caches.match(absolute('index.html'))) || Response.error();
      }
    })());
    return;
  }

  // Everything else is content-hashed (or versioned with the cache), so the cache wins.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok && !url.pathname.startsWith(`${BASE}og/`)) cache.put(request, response.clone());
    return response;
  })());
});
